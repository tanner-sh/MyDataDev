package com.example.dbadmin.service;

import com.example.dbadmin.config.AppProperties;
import com.example.dbadmin.repo.AuditRepository;
import com.example.dbadmin.repo.MetadataWriteQueue;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;

import java.nio.file.Path;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class RemoveAiAssistantMigrationTest {
    @Test
    void upgradeFromV33DropsAssistantDataAndPreservesCredentialsMcpAndAudit(@TempDir Path directory) throws Exception {
        String url = "jdbc:h2:mem:assistant-upgrade-" + UUID.randomUUID() + ";MODE=PostgreSQL";
        var source = new DriverManagerDataSource(url, "sa", "");
        try (var keepAlive = source.getConnection()) {
            Flyway.configure().dataSource(source).target("33").load().migrate();
            var jdbc = new JdbcTemplate(source);
            String masterKey = UUID.randomUUID().toString();
            var crypto = new CryptoService(masterKey);
            jdbc.update("""
                    INSERT INTO db_connection(id, name, db_type, jdbc_url, encrypted_password, ssh_encrypted_password)
                    VALUES (7, 'db', 'H2', 'jdbc:h2:mem:target', ?, ?)
                    """, crypto.encrypt("db-password"), crypto.encrypt("ssh-password"));
            jdbc.update("""
                    INSERT INTO storage_profile(name, type, host, port, encrypted_password)
                    VALUES ('storage', 'SFTP', 'localhost', 22, ?)
                    """, crypto.encrypt("storage-password"));
            jdbc.update("INSERT INTO mcp_agent(agent_id, key_hash) VALUES ('legacy', 'old-hash')");
            var audit = new AuditRepository(jdbc, MetadataWriteQueue.inline());
            audit.onConnection("admin", "AI_AGENT_CHAT", 7, "outcome=completed");

            jdbc.update("""
                    INSERT INTO ai_settings(id, enabled, provider, model, api_key_cipher, effort)
                    VALUES (1, TRUE, 'ANTHROPIC', 'test-model', ?, 'HIGH')
                    """, crypto.encrypt("retired-key"));
            jdbc.update("INSERT INTO ai_connection_policy(connection_id, schema_sharing) VALUES (7, 'STRUCTURE')");
            jdbc.update("""
                    INSERT INTO ai_business_glossary(connection_id, term, aliases, object_names)
                    VALUES (7, '客户', '[]', '["customers"]')
                    """);
            jdbc.update("INSERT INTO ai_glossary_gap(connection_id, term, normalized_term) VALUES (7, '买家', '买家')");
            jdbc.update("INSERT INTO ai_usage_daily(usage_date, actor, model, requests) VALUES (CURRENT_DATE, 'admin', 'test-model', 1)");

            Flyway.configure().dataSource(source).load().migrate();

            assertThat(jdbc.queryForList("""
                    SELECT table_name FROM information_schema.tables WHERE table_schema = 'PUBLIC'
                    """, String.class)).doesNotContain("AI_SETTINGS", "AI_CONNECTION_POLICY", "AI_BUSINESS_GLOSSARY",
                    "AI_GLOSSARY_GAP", "AI_USAGE_DAILY");
            assertThat(jdbc.queryForObject("SELECT key_hash FROM mcp_agent WHERE agent_id = 'legacy'", String.class))
                    .isEqualTo("old-hash");
            assertThat(jdbc.queryForObject("SELECT action FROM audit_log WHERE connection_id = 7", String.class))
                    .isEqualTo("AI_AGENT_CHAT");
            assertThat(audit.verifyChain().valid()).isTrue();

            var inventory = new EncryptedSecretInventory(jdbc);
            var keyFile = directory.resolve("master.key");
            var properties = new AppProperties();
            properties.setCryptoKeyFile(keyFile.toString());
            var keyStore = new CryptoKeyStore();
            keyStore.stageAdoption(keyFile, masterKey);
            var upgraded = new CryptoService(properties, new MockEnvironment(), keyStore, inventory);
            assertThat(keyFile).exists();
            assertThat(inventory.all()).extracting(secret -> upgraded.decrypt(secret.ciphertext()))
                    .containsExactlyInAnyOrder("db-password", "ssh-password", "storage-password");
        }
    }
}
