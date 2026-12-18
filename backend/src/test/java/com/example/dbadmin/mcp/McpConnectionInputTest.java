package com.example.dbadmin.mcp;

import com.example.dbadmin.model.DbConnection;
import com.example.dbadmin.model.SshTunnelSettings;
import com.example.dbadmin.service.SshTunnelProfile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class McpConnectionInputTest {
    @ParameterizedTest
    @CsvSource({
            "mysql, jdbc:mysql://db.example:3306/demo?useSSL=true&serverTimezone=Asia/Shanghai",
            "postgresql, jdbc:postgresql://[::1]:5432/demo?sslmode=require",
            "oracle, jdbc:oracle:thin:@//localhost:1521/ORCLPDB1",
            "oracle, jdbc:oracle:thin:@host:1521:ORCL",
            "dm, jdbc:dm://localhost:5236",
            "oceanbase-oracle, jdbc:oceanbase://localhost:2881/demo",
            "oceanbase-mysql, jdbc:oceanbase://localhost:2881/demo",
            "sqlserver, jdbc:sqlserver://localhost:1433;databaseName=demo;encrypt=true",
            "mariadb, jdbc:mariadb://localhost:3306/demo",
            "clickhouse, jdbc:clickhouse://localhost:8123/default",
            "h2, jdbc:h2:mem:testdb",
            "sqlite, jdbc:sqlite::memory:"
    })
    void acceptsSimpleDatabaseAddresses(String type, String url) {
        assertThat(McpConnectionInput.validateUrl(url, type)).isEqualTo(url);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "jdbc:other://host", "jdbc:mysql://host:65536/db", "jdbc:h2:file:demo",
            "jdbc:sqlite:/tmp/demo.db", "jdbc:h2:mem:demo;INIT=anything",
            "jdbc:mysql://user:test-secret@host/db", "jdbc:postgresql://host/db?password=test-secret",
            "jdbc:sqlserver://host;databaseName=demo;password=test-secret", "jdbc:oracle:thin:user/test-secret@host:1521:ORCL"})
    void rejectsCustomOptionsAndCredentialsWithoutEchoingTheAddress(String url) {
        assertThatThrownBy(() -> McpConnectionInput.validateUrl(url, null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining("test-secret").hasMessageNotContaining("jdbc:");
    }

    @Test
    void changingTargetRequiresFreshCredentialsAndConsistentType() {
        var old = connection(null);
        assertThatThrownBy(() -> patch("jdbc:mysql://other/demo", "******").forUpdate(old))
                .hasMessageContaining("新密码");
        assertThatThrownBy(() -> patch("jdbc:postgresql://other/demo", "").forUpdate(old))
                .hasMessageContaining("不匹配");
        assertThat(patch("jdbc:mysql://other/demo", "").forUpdate(old).password()).isEmpty();
    }

    @Test
    void profilePatchPreservesAdvancedSettingsAndCannotRedirectATunnel() {
        var tunnel = new SshTunnelSettings(true, "jump", 2222, "ssh-user", "PASSWORD",
                "ciphertext", null, null, "SHA256:abc", false);
        var old = connection(tunnel);
        var updated = patch(null, null).forUpdate(old);
        assertThat(updated.initSql()).isEqualTo(old.initSql());
        assertThat(updated.description()).isEqualTo("updated");
        assertThat(updated.groupName()).isEqualTo(old.groupName());
        assertThat(SshTunnelProfile.toSettings(updated.ssh(), tunnel, ignored -> "changed")).isEqualTo(tunnel);
        assertThatThrownBy(() -> patch("jdbc:mysql://other/demo", "new").forUpdate(old)).hasMessageContaining("SSH");
    }

    private static McpConnectionInput patch(String address, String password) {
        return new McpConnectionInput(null, null, address, null, password, null, null, null, null, null, "updated");
    }

    private static DbConnection connection(SshTunnelSettings ssh) {
        return new DbConnection(1, "demo", "mysql", "jdbc:mysql://host/demo", "u", "encrypted", "test", false,
                "group", null, "demo", ssh == null ? null : "SET NAMES utf8", null, ssh, Instant.EPOCH, Instant.EPOCH);
    }
}
