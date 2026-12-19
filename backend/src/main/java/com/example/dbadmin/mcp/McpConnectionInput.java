package com.example.dbadmin.mcp;

import com.example.dbadmin.dto.ApiDtos.ConnectionRequest;
import com.example.dbadmin.dto.ApiDtos.SshTunnelRequest;
import com.example.dbadmin.model.DbConnection;
import com.example.dbadmin.model.SshTunnelSettings;
import com.example.dbadmin.service.ConnectionService;
import com.example.dbadmin.service.JdbcEndpoints;

import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/** 工具只提供直连参数。更新时区分未提供和显式清空，保留已有的隧道和初始化 SQL。 */
record McpConnectionInput(String name, String dbType, String jdbcUrl, String username, String password,
                          String environment, Boolean readonly, String groupName, String tags,
                          String defaultSchema, String description) {
    // 仅接受简单直连地址与列出的参数，防止 URL 引入文件路径、凭据或建连时执行的语句。
    private static final String HOST = "(?:[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*|\\[[0-9a-fA-F:]+])(?::[0-9]{1,5})?";
    private static final String DATABASE = "[\\p{L}0-9_.$-]+";
    private static final String OPTION = "(?:(?:useSSL|ssl|useUnicode|requireSSL|allowPublicKeyRetrieval)=(?:true|false)"
            + "|sslmode=(?:disable|allow|prefer|require|verify-ca|verify-full)"
            + "|characterEncoding=[a-zA-Z0-9_-]+|serverTimezone=[a-zA-Z0-9_/+-]+)";
    private static final Pattern NETWORK = Pattern.compile(
            "jdbc:(mysql|mariadb|postgresql|clickhouse|oceanbase|dm)://" + HOST + "(?:/(?:" + DATABASE + ")?)?"
                    + "(?:\\?" + OPTION + "(?:&" + OPTION + ")*)?");
    private static final Pattern ORACLE = Pattern.compile("jdbc:oracle:thin:@(?://)?" + HOST + "[/:]" + DATABASE);
    private static final Pattern SQL_SERVER = Pattern.compile("jdbc:sqlserver://" + HOST
            + "(?:;databaseName=" + DATABASE + ")?(?:;encrypt=(?:true|false))?;?");
    private static final Pattern H2_MEMORY = Pattern.compile("jdbc:h2:mem:[a-zA-Z0-9_-]+");

    static String validateUrl(String jdbcUrl, String dbType) {
        String url = jdbcUrl == null ? "" : jdbcUrl.trim();
        if (url.isEmpty() || url.length() > 1000) throw new IllegalArgumentException("jdbcUrl 必填，最多 1000 个字符。");
        var network = NETWORK.matcher(url);
        String driver;
        if (network.matches()) driver = network.group(1);
        else if (ORACLE.matcher(url).matches()) driver = "oracle";
        else if (SQL_SERVER.matcher(url).matches()) driver = "sqlserver";
        else if (H2_MEMORY.matcher(url).matches()) driver = "h2";
        else if ("jdbc:sqlite::memory:".equals(url)) driver = "sqlite";
        else throw new IllegalArgumentException("请提供简单的 JDBC 直连地址，账号和密码单独传入。文件库和自定义驱动参数请在客户端配置。");
        if (!driver.equals("h2") && !driver.equals("sqlite")) {
            try {
                JdbcEndpoints.locate(url);
            } catch (IllegalArgumentException error) {
                throw new IllegalArgumentException("请检查 JDBC 主机和端口。");
            }
        }
        if (dbType != null) {
            boolean matches = driver.equals("oceanbase")
                    ? dbType.equals("oceanbase-mysql") || dbType.equals("oceanbase-oracle")
                    : driver.equals(dbType);
            if (!matches) throw new IllegalArgumentException("dbType 与 JDBC 地址不匹配。");
        }
        return url;
    }

    static String normalizeEnvironment(String value) {
        return switch (value == null ? "dev" : value.trim().toLowerCase(Locale.ROOT)) {
            case "dev" -> "dev";
            case "test", "testing" -> "test";
            case "prod", "production" -> "prod";
            default -> throw new IllegalArgumentException("environment 只支持 dev、test、prod。");
        };
    }

    ConnectionRequest forCreate() {
        if (dbType == null || dbType.isBlank()) throw new IllegalArgumentException("dbType 不能为空。");
        if (ConnectionService.PASSWORD_MASK.equals(password)) throw new IllegalArgumentException("新连接不能使用密码掩码。");
        String type = dbType.trim().toLowerCase(Locale.ROOT);
        return new ConnectionRequest(name, type, validateUrl(jdbcUrl, type), username, password,
                normalizeEnvironment(environment), !Boolean.FALSE.equals(readonly), groupName, tags, defaultSchema, null, description);
    }

    ConnectionRequest forUpdate(DbConnection old) {
        String type = dbType == null ? old.dbType() : dbType.trim().toLowerCase(Locale.ROOT);
        String url = jdbcUrl == null ? old.jdbcUrl() : jdbcUrl.trim();
        String user = username == null ? old.username() : username;
        String env = normalizeEnvironment(environment == null ? old.environment() : environment);
        if (old.readonly() && Boolean.FALSE.equals(readonly)) {
            throw new IllegalArgumentException("不能通过 MCP 解除连接的只读限制。");
        }
        if ("prod".equals(normalizeEnvironment(old.environment())) && !"prod".equals(env)) {
            throw new IllegalArgumentException("不能通过 MCP 移除生产环境标记。");
        }
        if (!url.equals(old.jdbcUrl()) || !type.equals(old.dbType()) || !Objects.equals(user, old.username())) {
            if (old.usesSshTunnel() || (old.initSql() != null && !old.initSql().isBlank())) {
                throw new IllegalArgumentException("已配置 SSH 隧道或初始化 SQL 的连接，请在客户端修改目标和账号。");
            }
            validateUrl(url, type);
            if (password == null || ConnectionService.PASSWORD_MASK.equals(password)) {
                throw new IllegalArgumentException("变更地址、类型或账号时必须明确提供新密码，无密码请传空字符串。");
            }
        }
        return new ConnectionRequest(name == null ? old.name() : name, type, url, user, password, env,
                readonly == null ? old.readonly() : readonly, groupName == null ? old.groupName() : groupName,
                tags == null ? old.tags() : tags, defaultSchema == null ? old.defaultSchema() : defaultSchema,
                old.initSql(), description == null ? old.description() : description, retainTunnel(old.sshTunnel()));
    }

    private static SshTunnelRequest retainTunnel(SshTunnelSettings ssh) {
        if (ssh == null || !ssh.enabled()) return null;
        return new SshTunnelRequest(true, ssh.host(), ssh.port(), ssh.username(), ssh.authMode(),
                null, null, null, ssh.serverFingerprint(), ssh.skipHostKeyCheck());
    }
}
