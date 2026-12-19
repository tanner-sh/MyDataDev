package com.example.dbadmin.mcp;

import com.example.dbadmin.dto.ApiDtos.ConnectionRequest;
import com.example.dbadmin.dto.McpAdminDtos.McpAgentCreateRequest;
import com.example.dbadmin.dto.McpAdminDtos.McpAgentGrant;
import com.example.dbadmin.repo.MetadataWriteQueue;
import com.example.dbadmin.service.ConnectionService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:mcp-manager;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa", "spring.datasource.password=",
        "app.crypto-key-file=target/test-secrets/mcp-manager.key",
        "app.backup.directory=${java.io.tmpdir}/mydatadev-mcp-manager-backups"
})
@AutoConfigureMockMvc
class McpConnectionToolsIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired ConnectionService connections;
    @Autowired McpConfigurationService configuration;
    @Autowired MetadataWriteQueue writes;

    private String credential;
    private String session;
    private int rpcId = 1;

    @Test
    void managesFirstConnectionInSameSessionWithoutLeakingSecretsOrGrantingWrites() throws Exception {
        mvc.perform(post("/api/mcp/agents").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"agentId":"empty","grants":[]}
                                """))
                .andExpect(status().isBadRequest());

        var agent = mvc.perform(post("/api/mcp/agents").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"agentId":"manager","grants":[],"allowConnectionManagement":true}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.agent.allowConnectionManagement").value(true))
                .andReturn();
        var createdAgent = json.readTree(agent.getResponse().getContentAsByteArray());
        long agentId = createdAgent.at("/agent/id").asLong();
        initialize(createdAgent.path("credential").asText());
        var list = success("db_list_connections", Map.of());
        assertThat(list.path("allowConnectionManagement").asBoolean()).isTrue();
        assertThat(list.path("connections")).isEmpty();

        reject("db_test_connection", Map.of("jdbcUrl", "jdbc:h2:mem:mcp-manager"), "INVALID_REQUEST");
        reject("db_test_connection", Map.of("jdbcUrl", "jdbc:h2:mem:prod", "environment", "prod"), "PRODUCTION_ACCESS_DENIED");
        reject("db_create_connection", Map.of("name", "prod", "environment", "Production", "dbType", "h2",
                "jdbcUrl", "jdbc:h2:mem:prod", "productionConfirmation", "prod"), "PRODUCTION_ACCESS_DENIED");
        reject("db_create_connection", Map.of("name", "n".repeat(121), "dbType", "h2", "jdbcUrl", "jdbc:h2:mem:invalid"), "INVALID_REQUEST");
        String url = "jdbc:h2:mem:agent-target";
        assertThat(success("db_test_connection", Map.of("jdbcUrl", url, "username", "sa")).path("ok").asBoolean()).isTrue();
        assertThat(connections.list()).noneMatch(c -> c.jdbcUrl().equals(url));
        var created = success("db_create_connection", Map.of("name", "演示", "dbType", "h2", "jdbcUrl", url,
                "username", "demo_user", "password", "test-only-password", "tags", "one,two"));
        long id = created.path("connectionId").asLong();
        assertThat(id).isPositive();
        assertThat(created.path("readonly").asBoolean()).isTrue();
        assertThat(created.path("accessLevel").asText()).isEqualTo("READ_ONLY");
        assertThat(jdbc.queryForObject("SELECT access_mode FROM connection_access_policy WHERE connection_id=?", String.class, id))
                .isEqualTo("RESTRICTED");
        assertThat(connections.require(id).encryptedPassword()).isNotBlank().isNotEqualTo("test-only-password");
        assertThat(success("db_list_connections", Map.of()).at("/connections/0/connectionId").asLong()).isEqualTo(id);
        assertThat(success("db_test_connection", Map.of("connectionId", id)).path("ok").asBoolean()).isTrue();
        reject("db_test_connection", Map.of("connectionId", id, "jdbcUrl", "jdbc:h2:mem:other"), "INVALID_REQUEST");
        success("db_query", Map.of("connectionId", id, "query", "SELECT 1"));
        reject("db_execute", Map.of("connectionId", id, "statement", "CREATE TABLE no_writes(id INT)"), "INVALID_REQUEST");
        reject("db_update_connection", Map.of("connectionId", id, "readonly", false), "INVALID_REQUEST");
        reject("db_update_connection", Map.of("connectionId", id, "jdbcUrl", "jdbc:h2:mem:changed"), "INVALID_REQUEST");
        reject("db_update_connection", Map.of("connectionId", id, "environment", "Production"), "PRODUCTION_ACCESS_DENIED");
        var changed = success("db_update_connection", Map.of("connectionId", id, "name", "新名称", "description", "说明"));
        assertThat(changed.path("name").asText()).isEqualTo("新名称");
        assertThat(connections.password(id)).isEqualTo("test-only-password");
        assertThat(connections.require(id).tags()).isEqualTo("one,two");
        reject("db_delete_connection", Map.of("connectionId", id, "confirmName", "演示"), "DELETE_CONFIRMATION_REQUIRED");
        assertThat(success("db_delete_connection", Map.of("connectionId", id, "confirmName", "新名称")).path("ok").asBoolean()).isTrue();
        assertThat(configuration.snapshot().agents().get("manager").connectionIds()).isEmpty();
        assertThat(connections.list()).noneMatch(c -> c.id() == id);

        var unlisted = success("db_create_connection", Map.of("name", "不授权", "dbType", "h2",
                "jdbcUrl", "jdbc:h2:mem:unlisted", "autoGrant", false));
        assertThat(unlisted.path("accessLevel").isNull()).isTrue();
        long unlistedId = unlisted.path("connectionId").asLong();
        reject("db_update_connection", Map.of("connectionId", unlistedId, "name", "越权"), "INVALID_REQUEST");
        reject("db_delete_connection", Map.of("connectionId", unlistedId, "confirmName", "不授权"), "INVALID_REQUEST");
        reject("db_test_connection", Map.of("connectionId", unlistedId), "INVALID_REQUEST");

        mvc.perform(put("/api/mcp/agents/{id}", agentId).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"enabled":true,"grants":[],"allowConnectionManagement":false}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.allowConnectionManagement").value(false));
        reject("db_test_connection", Map.of("jdbcUrl", url), "CONNECTION_MANAGEMENT_DENIED");
        var drained = new CountDownLatch(1);
        writes.submit(drained::countDown);
        assertThat(drained.await(5, TimeUnit.SECONDS)).isTrue();
        var details = jdbc.queryForList("SELECT detail FROM audit_log WHERE actor='mcp:manager'", String.class);
        assertThat(details).anyMatch(line -> line.contains("tool=db_create_connection;status=success"))
                .anyMatch(line -> line.contains("tool=db_delete_connection;status=error"));
        assertThat(details.toString()).doesNotContain("test-only-password", "demo_user", url);
    }

    @Test
    void fullSqlGrantDoesNotConferAnyManagementTool() throws Exception {
        var target = connections.create(new ConnectionRequest("full", "h2", "jdbc:h2:mem:full", "sa", "", "dev", false), "admin");
        var agent = configuration.createAgent(new McpAgentCreateRequest("full-agent",
                List.of(new McpAgentGrant(target.id(), "FULL")), false), "admin");
        initialize(agent.credential());
        String denied = "CONNECTION_MANAGEMENT_DENIED";
        reject("db_test_connection", Map.of("connectionId", target.id()), denied);
        reject("db_create_connection", Map.of("name", "other", "dbType", "h2", "jdbcUrl", "jdbc:h2:mem:other"), denied);
        reject("db_update_connection", Map.of("connectionId", target.id(), "name", "other"), denied);
        reject("db_delete_connection", Map.of("connectionId", target.id(), "confirmName", "full"), denied);
        assertThat(connections.require(target.id()).name()).isEqualTo("full");
    }

    @Test
    void productionRequiresExplicitPermissionAndExactName() throws Exception {
        var agent = configuration.createAgent(new McpAgentCreateRequest("prod-agent", List.of(), true, true), "admin");
        initialize(agent.credential());
        reject("db_create_connection", Map.of("name", "live", "environment", "production", "dbType", "h2",
                "jdbcUrl", "jdbc:h2:mem:live"), "PRODUCTION_CONFIRMATION_REQUIRED");
        var created = success("db_create_connection", Map.of("name", "live", "environment", "prod", "dbType", "h2",
                "jdbcUrl", "jdbc:h2:mem:live", "productionConfirmation", "live", "readonly", false));
        long id = created.path("connectionId").asLong();
        assertThat(created.path("accessLevel").asText()).isEqualTo("READ_ONLY");
        reject("db_update_connection", Map.of("connectionId", id, "name", "changed"), "PRODUCTION_CONFIRMATION_REQUIRED");
        reject("db_update_connection", Map.of("connectionId", id, "environment", "dev",
                "productionConfirmation", "live"), "INVALID_REQUEST");
        success("db_update_connection", Map.of("connectionId", id, "name", "changed", "productionConfirmation", "live"));
        success("db_delete_connection", Map.of("connectionId", id, "confirmName", "changed"));
    }

    private void initialize(String key) throws Exception {
        credential = key;
        var result = request("""
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25",
                "capabilities":{},"clientInfo":{"name":"manager-test","version":"1.0"}}}
                """);
        session = result.getResponse().getHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER);
        assertThat(session).isNotBlank();
    }

    private JsonNode success(String tool, Map<String, Object> args) throws Exception {
        JsonNode result = call(tool, args);
        assertThat(result.path("isError").asBoolean(true)).as(result.toString()).isFalse();
        return result.path("structuredContent");
    }

    private void reject(String tool, Map<String, Object> args, String code) throws Exception {
        var result = call(tool, args);
        assertThat(result.path("isError").asBoolean()).as(result.toString()).isTrue();
        assertThat(result.at("/content/0/text").asText()).startsWith("[" + code + "]");
    }

    private JsonNode call(String tool, Map<String, Object> args) throws Exception {
        String body = json.writeValueAsString(Map.of("jsonrpc", "2.0", "id", ++rpcId, "method", "tools/call",
                "params", Map.of("name", tool, "arguments", args)));
        String response = request(body).getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(response).doesNotContain("test-only-password", "demo_user", "jdbc:h2:", "encryptedPassword");
        String data = response.lines().filter(line -> line.startsWith("data:")).findFirst().orElseThrow();
        return json.readTree(data.substring(5)).path("result");
    }

    private MvcResult request(String body) throws Exception {
        var request = post("/mcp").header(HttpHeaders.AUTHORIZATION, "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON).accept(MediaType.APPLICATION_JSON, MediaType.TEXT_EVENT_STREAM)
                .content(body);
        if (session != null) request.header(McpApiKeyAuthenticationFilter.SESSION_HEADER, session);
        MvcResult result = mvc.perform(request).andExpect(status().isOk()).andReturn();
        return result.getRequest().isAsyncStarted() ? mvc.perform(asyncDispatch(result)).andReturn() : result;
    }
}
