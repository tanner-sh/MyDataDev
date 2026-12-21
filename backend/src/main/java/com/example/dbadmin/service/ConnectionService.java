package com.example.dbadmin.service;

import com.example.dbadmin.api.ApiProblemException;
import com.example.dbadmin.dto.ApiDtos.ConnectionRequest;
import com.example.dbadmin.dto.ApiDtos.ConnectionResponse;
import com.example.dbadmin.dto.ApiDtos.TestConnectionRequest;
import com.example.dbadmin.core.DatabaseDialect;
import com.example.dbadmin.core.DialectRegistry;
import com.example.dbadmin.model.DbConnection;
import com.example.dbadmin.model.SshTunnelSettings;
import com.example.dbadmin.repo.AuditRepository;
import com.example.dbadmin.repo.BackupTaskRepository;
import com.example.dbadmin.repo.ConnectionRepository;
import com.example.dbadmin.repo.RestoreJobRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;

import java.sql.Connection;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class ConnectionService {
    public void requireNoManualTransaction(long connectionId) {
        if (transactions != null && transactions.activeFor(connectionId) != null) {
            throw new IllegalArgumentException("请先结束该连接的手动事务，再执行脚本事务。");
        }
    }

    public static final String PASSWORD_MASK = "******";

    /**
     * Connection rows resolved by id.
     *
     * <p>Nearly every API call needs the row at least once, and several need it
     * twice — {@code open(id)} looks it up and the caller then looks it up again
     * for its dialect — so an H2 round trip and an AES decrypt were paying for
     * the same immutable snapshot repeatedly. {@link ConnectionRepository} is
     * only reachable through this service, so eviction on update and delete
     * covers every writer.</p>
     */
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ConnectionService.class);
    private final java.util.Set<Long> oceanBaseUnverified = ConcurrentHashMap.newKeySet();
    private final Map<Long, DbConnection> cachedConnections = new ConcurrentHashMap<>();
    private final Map<Long, String> cachedPasswords = new ConcurrentHashMap<>();
    /** 解密后的隧道参数；只缓存真的启用了隧道的连接。 */
    private final Map<Long, SshTunnelSpec> cachedSshSpecs = new ConcurrentHashMap<>();

    private final ConnectionRepository repository;
    private final CryptoService crypto;
    private final AuditRepository audit;
    private final BackupTaskRepository backupTasks;
    private final MetadataCacheService metadataCache;
    private final RemoteDataSourceRegistry dataSources;
    private final DialectRegistry dialectRegistry;
    private final RestoreJobRepository restoreJobs;
    private final SqlTransactionRegistry transactions;
    private final SqlScriptSplitter scriptSplitter;
    private final SqlStatementClassifier statementClassifier;

    @Autowired
    public ConnectionService(ConnectionRepository repository, CryptoService crypto, AuditRepository audit, BackupTaskRepository backupTasks, MetadataCacheService metadataCache, RemoteDataSourceRegistry dataSources, DialectRegistry dialectRegistry, RestoreJobRepository restoreJobs, SqlTransactionRegistry transactions, SqlScriptSplitter scriptSplitter, SqlStatementClassifier statementClassifier) {
        this.repository = repository;
        this.crypto = crypto;
        this.audit = audit;
        this.backupTasks = backupTasks;
        this.metadataCache = metadataCache;
        this.dataSources = dataSources;
        this.dialectRegistry = dialectRegistry;
        this.restoreJobs = restoreJobs;
        this.transactions = transactions;
        this.scriptSplitter = scriptSplitter;
        this.statementClassifier = statementClassifier;
    }

    private com.example.dbadmin.repo.SqlFileExecutionRepository sqlFiles;

    @Autowired
    void setSqlFiles(com.example.dbadmin.repo.SqlFileExecutionRepository sqlFiles) { this.sqlFiles = sqlFiles; }

    private void requireNoSqlFile(long id) {
        if (sqlFiles != null && sqlFiles.countRunningByConnection(id) > 0) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "CONNECTION_SQL_FILE_ACTIVE",
                    "该连接有排队或正在执行的 SQL 文件任务，请等待任务结束后再修改、删除或关闭连接池。");
        }
    }

    public List<ConnectionResponse> list() {
        return repository.findAll().stream().map(this::toResponse).toList();
    }

    public ConnectionResponse create(ConnectionRequest request, String actor) {
        DbConnection c = toModel(0, request, crypto.encrypt(request.password()), null);
        long id = repository.insert(c);
        audit.onConnection(actor, "CONNECTION_CREATE", id, request.name(), auditAddress(actor, request.jdbcUrl()));
        return toResponse(repository.findById(id).orElseThrow());
    }

    // 已有 URL 可能带驱动凭据。MCP 的审计只按连接 ID 和名称定位。
    private String auditAddress(String actor, String jdbcUrl) {
        return actor != null && actor.startsWith("mcp:") ? "MCP" : jdbcUrl;
    }

    /** 部分更新和按名称确认删除都依赖之前读到的配置。在与 Web 写入相同的锁内复核。 */
    private void requireUnchanged(DbConnection expected) {
        if (repository.findById(expected.id()).filter(expected::equals).isEmpty()) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "CONNECTION_CHANGED", "连接已变更，请刷新后重新确认。");
        }
    }

    public synchronized ConnectionResponse updateIfUnchanged(DbConnection expected, ConnectionRequest request, String actor) {
        requireUnchanged(expected);
        return update(expected.id(), request, actor);
    }

    public synchronized void deleteIfUnchanged(DbConnection expected, String actor) {
        requireUnchanged(expected);
        delete(expected.id(), actor);
    }

    public synchronized ConnectionResponse update(long id, ConnectionRequest request, String actor) {
        requireNoSqlFile(id);
        DbConnection old = require(id);
        if (backupTasks.countRunningByConnectionId(id) > 0) {
            throw new IllegalStateException("该连接有正在执行的备份任务，请等待备份完成后再修改连接。");
        }
        if (restoreJobs.countActiveByConnectionId(id) > 0) {
            throw new IllegalStateException("该连接有正在执行的恢复任务，请等待恢复完成后再修改连接。");
        }
        requireNoOpenTransaction(id, "修改连接");
        String secret = reusesStoredPassword(request.password())
                ? old.encryptedPassword()
                : crypto.encrypt(request.password());
        repository.update(id, toModel(id, request, secret, old.sshTunnel()));
        evictConnection(id);
        metadataCache.evictConnection(id);
        audit.onConnection(actor, "CONNECTION_UPDATE", id, request.name(), auditAddress(actor, request.jdbcUrl()));
        return toResponse(repository.findById(id).orElseThrow());
    }

    public synchronized void delete(long id, String actor) {
        requireNoSqlFile(id);
        DbConnection c = require(id);
        int refs = backupTasks.countByConnectionId(id);
        if (refs > 0) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "CONNECTION_HAS_BACKUP_TASKS",
                    "该连接存在 " + refs + " 个关联备份任务，请先删除相关备份任务后再删除连接。");
        }
        if (restoreJobs.countActiveByConnectionId(id) > 0) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "CONNECTION_RESTORE_RUNNING",
                    "该连接有正在执行的恢复任务，请等待恢复完成后再删除连接。");
        }
        requireNoOpenTransaction(id, "删除连接");
        repository.delete(id);
        evictConnection(id);
        metadataCache.evictConnection(id);
        audit.onConnection(actor, "CONNECTION_DELETE", id, c.name(), auditAddress(actor, c.jdbcUrl()));
    }

    /** 远程连接池的当前状态，给运维界面用。快照只读。 */
    public java.util.List<RemoteDataSourceRegistry.PoolSnapshot> poolSnapshot() {
        return dataSources.poolSnapshot();
    }

    /** 同时能存在多少个池；界面拿它算「还剩多少名额」。 */
    public int poolCapacity() {
        return dataSources.capacity();
    }

    /**
     * 手动关闭一条连接的池。
     *
     * <p>与改连接配置时走的是同一条淘汰路径，只是这次由人触发：跳板机换过、目标库重启过、
     * 或者名额被一堆闲池占着而自动淘汰又轮不到它。下一次请求会重新建池。</p>
     *
     * <p>手动事务开着时拒绝 —— 事务正握着池里的一条连接，关掉池等于把它连同未提交的改动
     * 一起扔掉，而调用方以为事务还在。</p>
     */
    public synchronized void closePool(long id, String actor) {
        requireNoSqlFile(id);
        DbConnection connection = require(id);
        requireNoOpenTransaction(id, "关闭连接池");
        evictConnection(id);
        audit.onConnection(actor, "CONNECTION_POOL_CLOSE", id, connection.name(), "手动关闭远程连接池");
    }

    /**
     * 手动事务开着时不许改动连接。
     *
     * <p>改连接会淘汰远程连接池，而事务正握着池里的一条连接；删连接更糟：事务会留在注册表里
     * 指向一个已经不存在的连接，之后既执行不了（要查连接配置）也没人记得回滚它。与已有的
     * 备份/恢复任务一样，先让用户自己了结。</p>
     */
    private void requireNoOpenTransaction(long id, String action) {
        if (transactions.activeFor(id) == null) return;
        throw new ApiProblemException(
                HttpStatus.CONFLICT,
                "CONNECTION_TRANSACTION_OPEN",
                "该连接上有未结束的手动事务，请先提交或回滚后再" + action + "。"
        );
    }

    public java.util.List<com.example.dbadmin.dto.ApiDtos.ConnectionTestStep> diagnose(TestConnectionRequest request) throws Exception {
        return dataSources.testDetailed(request.jdbcUrl().trim(), request.username(), request.password(), specOf(request.ssh(), null), true);
    }

    public java.util.List<com.example.dbadmin.dto.ApiDtos.ConnectionTestStep> diagnoseExisting(long id, ConnectionRequest request) throws Exception {
        DbConnection old = require(id);
        if (request == null) return dataSources.testDetailed(old.jdbcUrl(), old.username(), crypto.decrypt(old.encryptedPassword()),
                SshTunnelProfile.toSpec(old.sshTunnel(), crypto::decrypt), true);
        String password = reusesStoredPassword(request.password()) ? crypto.decrypt(old.encryptedPassword()) : request.password();
        return dataSources.testDetailed(request.jdbcUrl().trim(), request.username(), password, specOf(request.ssh(), old.sshTunnel()), true);
    }

    public void test(TestConnectionRequest request) throws Exception {
        // 新连接还没有存过密钥，掩码在这里没有可沿用的旧值，等价于「没填」。
        dataSources.test(request.jdbcUrl().trim(), request.username(), request.password(), specOf(request.ssh(), null));
    }

    public void testExisting(long id) throws Exception {
        try (Connection ignored = open(id)) {
        }
    }

    public void testExisting(long id, ConnectionRequest request) throws Exception {
        if (request == null) {
            testExisting(id);
            return;
        }
        DbConnection old = require(id);
        String password = reusesStoredPassword(request.password())
                ? crypto.decrypt(old.encryptedPassword())
                : request.password();
        dataSources.test(request.jdbcUrl().trim(), request.username(), password, specOf(request.ssh(), old.sshTunnel()));
    }

    /**
     * 按连接配置打开一条连接，未指定命名空间即落到连接上配置的默认命名空间。
     *
     * <p>这里必须和 {@link #open(long, String)} 走同一条回落逻辑：之前这个重载直接返回原始
     * 连接，于是 SQL 文件执行、导出、备份这些不带 schema 参数的调用方全都绕过了默认命名空间，
     * 脚本里的无限定表名会落到登录账号的默认库，而不是用户在连接上配置的那个。</p>
     */
    public com.example.dbadmin.core.DatabaseServerInfo serverInfo(long id) throws Exception {
        DbConnection configured = require(id);
        try (Connection connection = dataSources.open(configured, password(id), sshSpec(id))) {
            return com.example.dbadmin.core.DatabaseServerInfo.inspect(connection, configured.dbType());
        }
    }

    public Connection open(long id) throws Exception {
        return open(id, null);
    }

    public Connection open(long id, String schemaName) throws Exception {
        DbConnection configured = require(id);
        // 未指定命名空间时用连接上配置的默认值，省去每次打开连接后再手动切库。
        if (schemaName == null || schemaName.isBlank()) schemaName = configured.defaultSchema();
        Connection connection = dataSources.open(configured, password(id), sshSpec(id));
        try {
            // 验证不了的连接只警告一次，之后不再每次借出都多跑两条注定失败的字典查询；改连接配置时重新验证。
            if (!oceanBaseUnverified.contains(id)) {
                var info = com.example.dbadmin.core.DatabaseServerInfo.validateOceanBase(connection, configured.dbType());
                if (info != null && info.typeMatches() == null && oceanBaseUnverified.add(id)) {
                    log.warn("连接 {}（{}）：{}", id, configured.name(), String.join(" ", info.warnings()));
                }
            }
        } catch (Exception error) {
            try { connection.close(); } catch (Exception closeError) { error.addSuppressed(closeError); }
            throw error;
        }
        if (schemaName == null || schemaName.isBlank()) return connection;
        var dialect = dialectRegistry.dialectFor(configured);
        boolean handedOut = false;
        try {
            // 池化连接上的 setCatalog/setSchema 不会被 Hikari 归还时重置，必须自己还原，
            // 否则下一个借用者（表浏览、元数据、备份、MCP 查询）会静默继承这个命名空间。
            String original = NamespaceScopedConnection.readNamespace(connection, dialect);
            dialect.activateNamespace(connection, schemaName);
            Connection scoped = NamespaceScopedConnection.wrap(
                    connection, dialect, original, () -> {
                        try { BorrowedConnection.discardOnClose(connection); }
                        catch (java.sql.SQLException error) { throw new IllegalStateException("无法淘汰受影响的数据库连接", error); }
                    }
            );
            handedOut = true;
            return scoped;
        } catch (Exception | LinkageError error) {
            // LinkageError：驱动声明了 JDBC 接口却没实现（AbstractMethodError），对用户来说同样是「切不过去」。
            String targetKind = dialect.namespaceKind() == DatabaseDialect.NamespaceKind.CATALOG
                    ? "数据库"
                    : "Schema";
            throw new IllegalArgumentException("无法切换到" + targetKind + "：" + schemaName, error);
        } finally {
            // 借出的连接只有两个去处：包好交给调用方，或者还回池里。收尾只写在 catch (Exception) 里时，
            // 驱动抛出的 Error 会让它两头都不去 —— 每失败一次漏一条，直到连接池被借空。
            if (!handedOut) {
                try { BorrowedConnection.discardOnClose(connection); } finally { closeQuietly(connection); }
            }
        }
    }

    private static void closeQuietly(Connection connection) {
        try {
            connection.close();
        } catch (Exception ignored) {
            // 切换失败的原因已经在往外抛；关不掉的连接由连接池自己判定淘汰。
        }
    }

    public DbConnection require(long id) {
        DbConnection cached = cachedConnections.get(id);
        if (cached != null) return cached;
        DbConnection loaded = repository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Connection not found: " + id));
        cachedConnections.put(id, loaded);
        return loaded;
    }

    /**
     * 解开一段本机密文。
     *
     * <p>只给配置导出用：归档要把 SSH 密钥材料重新用口令加密，必须先还原成明文。
     * 其余调用方不该有解密任意密文的需要，所以这里没有更通用的入口。</p>
     */
    public String decryptSecret(String encrypted) {
        return encrypted == null || encrypted.isBlank() ? null : crypto.decrypt(encrypted);
    }

    public String revealPassword(long id, String actor) {
        String password = password(id);
        audit.onConnection(actor, "CONNECTION_PASSWORD_VIEW", id, "查看数据库密码");
        return password;
    }

    public String password(long id) {
        DbConnection c = require(id);
        String cached = cachedPasswords.get(id);
        if (cached != null) return cached;
        String decrypted = crypto.decrypt(c.encryptedPassword());
        cachedPasswords.put(id, decrypted);
        return decrypted;
    }

    /**
     * 这条连接的隧道参数，未启用隧道时返回 {@code null}。
     *
     * <p>和密码一样缓存：每次打开连接都解一遍 AES 私钥没有意义，而连接改动一定会走
     * {@link #evictConnection(long)}。</p>
     */
    private SshTunnelSpec sshSpec(long id) {
        DbConnection connection = require(id);
        if (!connection.usesSshTunnel()) return null;
        return cachedSshSpecs.computeIfAbsent(id, key -> SshTunnelProfile.toSpec(connection.sshTunnel(), crypto::decrypt));
    }

    /**
     * 把编辑器提交的隧道配置变成可用的隧道参数。
     *
     * <p>先按保存时的规则解释掩码、补默认值、做校验，再解密回来 —— 这样「测试连接」和真正
     * 保存后建连走的是同一条路径，不会出现测试通过但保存后连不上。</p>
     */
    private SshTunnelSpec specOf(com.example.dbadmin.dto.ApiDtos.SshTunnelRequest request, SshTunnelSettings existing) {
        return SshTunnelProfile.toSpec(SshTunnelProfile.toSettings(request, existing, crypto::encrypt), crypto::decrypt);
    }

    /**
     * 这条连接给原生工具用的地址：启用隧道时是隧道的本地入口，否则就是原地址。
     *
     * <p>调用方必须用 try-with-resources 包住返回值 —— 隧道要跟着这次备份/恢复一起结束。</p>
     */
    public RemoteDataSourceRegistry.NativeAccess openNativeAccess(long id) throws Exception {
        DbConnection connection = require(id);
        return dataSources.openNativeAccess(connection.jdbcUrl(), sshSpec(id));
    }

    void discardOnClose(Connection connection) throws java.sql.SQLException {
        BorrowedConnection.discardOnClose(connection);
    }

    /**
     * Drops every cached view of one connection. Always paired with the pool
     * eviction, because a changed row means the existing pool is stale too.
     */
    private void evictConnection(long id) {
        cachedConnections.remove(id);
        cachedPasswords.remove(id);
        cachedSshSpecs.remove(id);
        oceanBaseUnverified.remove(id);
        dataSources.evict(id);
    }

    private boolean reusesStoredPassword(String password) {
        // The explicit UI mask means "keep existing". An empty string means
        // the user intentionally cleared the password (common for local DBs).
        return password == null || PASSWORD_MASK.equals(password);
    }

    private DbConnection toModel(long id, ConnectionRequest r, String encryptedPassword, SshTunnelSettings existingSsh) {
        String initSql = ConnectionProfile.normalizeInitSql(r.initSql());
        // 保存时就把初始化 SQL 校验掉：它之后会在每条物理连接上隐式执行，等到建连时才报错
        // 就变成了一条连不上的连接，用户很难定位。
        ConnectionProfile.initStatements(initSql, scriptSplitter, statementClassifier);
        return new DbConnection(
                id,
                r.name().trim(),
                r.dbType().trim().toLowerCase(Locale.ROOT),
                r.jdbcUrl().trim(),
                r.username(),
                encryptedPassword,
                normalizeEnvironment(r.environment()),
                r.readonly(),
                ConnectionProfile.normalizeGroup(r.groupName()),
                ConnectionProfile.normalizeTags(r.tags()),
                ConnectionProfile.normalizeDefaultSchema(r.defaultSchema()),
                initSql,
                ConnectionProfile.normalizeDescription(r.description()),
                SshTunnelProfile.toSettings(r.ssh(), existingSsh, crypto::encrypt),
                Instant.now(),
                Instant.now()
        );
    }

    private ConnectionResponse toResponse(DbConnection c) {
        return new ConnectionResponse(
                c.id(), c.name(), c.dbType(), c.jdbcUrl(), c.username(), normalizeEnvironment(c.environment()), c.readonly(),
                c.groupName(), ConnectionProfile.parseTags(c.tags()), c.defaultSchema(), c.initSql(), c.description(),
                SshTunnelProfile.summarize(c.sshTunnel()),
                dialectRegistry.dialectFor(c).capabilities()
        );
    }

    private String normalizeEnvironment(String environment) {
        String normalized = environment == null ? "" : environment.trim().toLowerCase(Locale.ROOT);
        if ("production".equals(normalized)) normalized = "prod";
        if ("testing".equals(normalized)) normalized = "test";
        if ("test".equals(normalized) || "prod".equals(normalized)) {
            return normalized;
        }
        return "dev";
    }
}
