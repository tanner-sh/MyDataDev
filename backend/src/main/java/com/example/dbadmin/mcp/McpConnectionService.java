package com.example.dbadmin.mcp;

import com.example.dbadmin.access.ConnectionAccessService;
import com.example.dbadmin.api.ApiProblemException;
import com.example.dbadmin.dto.ApiDtos.ConnectionResponse;
import com.example.dbadmin.dto.ApiDtos.ConnectionTestResponse;
import com.example.dbadmin.dto.ApiDtos.MessageResponse;
import com.example.dbadmin.dto.ApiDtos.TestConnectionRequest;
import com.example.dbadmin.mcp.McpDtos.ManagedConnection;
import com.example.dbadmin.model.DbConnection;
import com.example.dbadmin.repo.McpConfigurationRepository;
import com.example.dbadmin.service.ConnectionService;
import jakarta.validation.Validator;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 连接管理与 SQL 档位独立；所有既有连接仍走 Agent 白名单和生产权限校验。 */
@Service
public class McpConnectionService {
    private final McpAccessService access;
    private final ConnectionService connections;
    private final ConnectionAccessService policies;
    private final McpConfigurationService configuration;
    private final McpConfigurationRepository repository;
    private final TransactionTemplate transactions;
    private final Validator validator;
    private final String metadataUrl;

    public McpConnectionService(McpAccessService access, ConnectionService connections, ConnectionAccessService policies,
                                McpConfigurationService configuration, McpConfigurationRepository repository,
                                PlatformTransactionManager manager, Validator validator,
                                @Value("${spring.datasource.url:}") String metadataUrl) {
        this.access = access;
        this.connections = connections;
        this.policies = policies;
        this.configuration = configuration;
        this.repository = repository;
        this.transactions = new TransactionTemplate(manager);
        this.validator = validator;
        this.metadataUrl = metadataUrl.split(";", 2)[0];
    }

    ConnectionTestResponse test(Long connectionId, String jdbcUrl, String username, String password, String environment) throws Exception {
        var agent = access.requireConnectionManagement();
        if (connectionId != null) {
            if (jdbcUrl != null || username != null || password != null || environment != null) {
                throw new IllegalArgumentException("测试已保存的连接时只传 connectionId，不能覆盖目标或凭据。");
            }
            access.requireConnection(connectionId);
            return new ConnectionTestResponse(true, "连接测试成功", connections.diagnoseExisting(connectionId, null));
        }
        requireEnvironment(agent, McpConnectionInput.normalizeEnvironment(environment));
        if (ConnectionService.PASSWORD_MASK.equals(password)) throw new IllegalArgumentException("新连接不能使用密码掩码。");
        String url = McpConnectionInput.validateUrl(jdbcUrl, null);
        rejectMetadataUrl(url);
        var request = new TestConnectionRequest(url, username, password);
        validate(request);
        return new ConnectionTestResponse(true, "连接测试成功", connections.diagnose(request));
    }

    ManagedConnection create(McpConnectionInput input, boolean autoGrant, String productionConfirmation) {
        var agent = access.requireConnectionManagement();
        var request = input.forCreate();
        validate(request);
        rejectMetadataUrl(request.jdbcUrl());
        requireEnvironment(agent, request.environment());
        confirmProduction(request.environment(), request.name().trim(), productionConfirmation);
        var configured = configuration.snapshot().agents().get(agent.id());
        if (configured == null || !configured.enabled() || !configured.allowConnectionManagement()) {
            throw new ApiProblemException(HttpStatus.FORBIDDEN, "CONNECTION_MANAGEMENT_DENIED", "连接管理权限已失效。");
        }
        var created = transactions.execute(status -> {
            int count = repository.lockAndCountGrants(configured.id());
            if (autoGrant && count >= 200) throw new IllegalArgumentException("Agent 已达到 200 条连接授权上限。");
            var connection = connections.create(request, agent.actor());
            policies.initializeAgentConnection(connection.id());
            if (autoGrant) repository.grantNewConnection(configured.id(), connection.id());
            return connection;
        });
        // 事务提交后才发布新授权。下一次请求（包括同一个 MCP session）马上可以使用。
        if (autoGrant) configuration.reload();
        return view(created, autoGrant ? McpAccessLevel.READ_ONLY : null);
    }

    ManagedConnection update(long connectionId, McpConnectionInput input, String productionConfirmation) {
        var agent = access.requireConnectionManagement();
        DbConnection old = access.requireConnection(connectionId);
        var request = input.forUpdate(old);
        validate(request);
        rejectMetadataUrl(request.jdbcUrl());
        requireEnvironment(agent, request.environment());
        confirmProduction(request.environment(), old.name(), productionConfirmation);
        var updated = connections.updateIfUnchanged(old, request, agent.actor());
        return view(updated, agent.levelFor(connectionId));
    }

    MessageResponse delete(long connectionId, String confirmName) {
        var agent = access.requireConnectionManagement();
        DbConnection old = access.requireConnection(connectionId);
        if (!old.name().equals(confirmName)) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "DELETE_CONFIRMATION_REQUIRED", "删除时 confirmName 必须与当前连接名完全一致。");
        }
        connections.deleteIfUnchanged(old, agent.actor());
        configuration.reload(); // 外键级联删除所有相关 Agent 的授权。
        return new MessageResponse(true, "已删除连接配置，未删除目标数据库。");
    }

    private void validate(Object request) {
        // 不拼接 violation 本身，里面含有 rejectedValue。
        var failures = validator.validate(request);
        if (!failures.isEmpty()) {
            var failure = failures.iterator().next();
            throw new IllegalArgumentException(failure.getPropertyPath() + " " + failure.getMessage());
        }
    }

    private void rejectMetadataUrl(String url) {
        if (metadataUrl.equalsIgnoreCase(url)) throw new IllegalArgumentException("不能将应用元数据库用作目标连接。");
    }

    private static void requireEnvironment(McpAgentPrincipal agent, String environment) {
        if ("prod".equals(environment) && !agent.allowProduction()) {
            throw new ApiProblemException(HttpStatus.FORBIDDEN, "PRODUCTION_ACCESS_DENIED", "当前 Agent 未获生产环境权限。");
        }
    }

    private static void confirmProduction(String environment, String name, String confirmation) {
        if ("prod".equals(environment) && !name.equals(confirmation)) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "PRODUCTION_CONFIRMATION_REQUIRED",
                    "请将 productionConfirmation 设为连接名，重命名时使用原名。");
        }
    }

    private static ManagedConnection view(ConnectionResponse response, McpAccessLevel level) {
        return new ManagedConnection(response.id(), response.name(), response.dbType(), response.environment(),
                response.readonly(), level == null ? null : level.name());
    }
}
