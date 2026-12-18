export type Connection = {
  id: number;
  name: string;
  dbType: string;
  jdbcUrl: string;
  username?: string;
  environment: string;
  readonly: boolean;
  /** 连接分组，仅用于组织列表。 */
  groupName?: string;
  tags?: string[];
  /** 连接级默认 schema/catalog：打开连接后资源树默认停在这里。 */
  defaultSchema?: string;
  /** 每建立一条物理数据库会话时执行的语句。 */
  initSql?: string;
  description?: string;
  /** SSH 隧道配置摘要；后端只回传「有没有配」，不回传任何密钥。 */
  ssh?: ConnectionSsh;
  capabilities: DatabaseCapabilities;
  /** 当前登录用户在这条连接上的服务端权限。 */
  permissions?: import('./accessControl').ConnectionPermission[];
};

export type ConnectionSshAuthMode = 'PASSWORD' | 'PRIVATE_KEY';

export type ConnectionSsh = {
  enabled: boolean;
  host?: string;
  port: number;
  username?: string;
  authMode: ConnectionSshAuthMode;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  serverFingerprint?: string;
  skipHostKeyCheck: boolean;
};

export type DatabaseCapabilities = {
  tableBrowse: boolean;
  tableEdit: boolean;
  tableDesign: boolean;
  explain: boolean;
  nativeBackupMethods: string[];
  nativeRestoreMethods?: string[];
  schemaObjects?: SchemaObjectCapability[];
  /** 能不能改列注释。SQLite 没有注释、SQL Server 要走扩展属性，这两家是 false。 */
  columnComments?: boolean;
};

export type SchemaObjectKind = 'VIEW' | 'MATERIALIZED_VIEW' | 'SEQUENCE' | 'TRIGGER' | 'PROCEDURE' | 'FUNCTION';
export type SchemaObjectOperation = 'LIST' | 'DETAIL' | 'SOURCE' | 'CREATE' | 'REPLACE' | 'DROP' | 'INVOKE' | 'REFRESH' | 'ENABLE' | 'DISABLE' | 'DEPENDENCIES';
export type SchemaObjectCapability = { kind: SchemaObjectKind; operations: SchemaObjectOperation[] };
export type SchemaObjectSummary = {
  objectKey: string;
  schemaName?: string;
  name: string;
  displayName: string;
  kind: SchemaObjectKind;
  subtype?: string;
  status?: string;
};
export type SchemaObjectPage = {
  items: SchemaObjectSummary[];
  total: number;
  totalExact: boolean;
  page: number;
  pageSize: number;
  hasMore: boolean;
  cachedAt?: string;
  cacheHit?: boolean;
};
export type SchemaObjectParameter = { position: number; name?: string; mode: 'IN' | 'OUT' | 'INOUT' | 'RETURN'; typeName?: string; jdbcType?: number; nullable: boolean };
export type SchemaObjectDependency = { schemaName?: string; name: string; kind: string; direction: string };
export type SchemaObjectDetail = {
  object: SchemaObjectSummary;
  source?: string;
  sourceAvailable: boolean;
  sourceUnavailableReason?: string;
  parameters: SchemaObjectParameter[];
  dependencies: SchemaObjectDependency[];
  dependenciesAvailable: boolean;
  dependenciesUnavailableReason?: string;
  structureVersion: string;
  operations: SchemaObjectOperation[];
  properties: Record<string, unknown>;
};
export type SchemaObjectLifecycleOperation = 'CREATE' | 'REPLACE' | 'DROP' | 'REFRESH' | 'ENABLE' | 'DISABLE';
export type SchemaObjectLifecycleRequest = {
  operation: SchemaObjectLifecycleOperation;
  kind: SchemaObjectKind;
  schemaName?: string;
  objectName: string;
  objectKey?: string;
  source?: string;
  structureVersion?: string;
  confirmation?: string;
};
/** 一条编译错误。line/position 指向创建语句里的位置。 */
export type CompilationError = { line?: number | null; position?: number | null; text?: string | null };
/** compilationErrors 非空表示对象建出来了但编译不过，它以不可用状态留在库里。 */
export type SchemaObjectLifecycleResponse = { sql: string[]; message: string; compilationErrors: CompilationError[] };
export type SchemaObjectTemplate = { kind: SchemaObjectKind; schemaName?: string; objectName: string; source: string };
export type RoutineArgumentInput = { position: number; name?: string; value?: string; nullValue: boolean };
export type RoutineOutParameter = { name?: string; typeName?: string; value: unknown };
export type RoutineResultItem = { kind: 'RESULT_SET' | 'UPDATE_COUNT'; result?: SqlResult; updateCount?: number };
export type RoutineInvokeResponse = { status: string; elapsedMs: number; returnValue?: unknown; outParameters: RoutineOutParameter[]; results: RoutineResultItem[]; truncated: boolean; messages: string[] };

export type DbObject = {
  schemaName?: string;
  name: string;
  type: string;
  remarks?: string | null;
  columns: { name: string; type: string; size: number; nullable: boolean; remarks?: string; ordinalPosition?: number; defaultValue?: string; identity?: boolean; generated?: boolean }[];
  indexes: { name: string; columnName: string; unique: boolean; ordinalPosition?: number }[];
};

export type ObjectDetail = DbObject & {
  primaryKeys: string[];
  primaryKeyName?: string | null;
  structureVersion: string;
};

export type ObjectDdl = { ddl: string; source?: string };
export type ObjectRowCount = { value?: number | null; exact: boolean; elapsedMs: number };

export type ObjectRelation = { constraintName?: string; pkSchemaName?: string; pkTableName: string; pkColumnName: string; fkSchemaName?: string; fkTableName: string; fkColumnName: string };
export type ObjectRelations = { importedKeys: ObjectRelation[]; exportedKeys: ObjectRelation[] };
/** remarks 为 undefined 表示这次不改注释，空串表示清空 —— 两者必须分开，否则改一次类型就会把注释抹掉。 */
export type ColumnDesign = { name: string; type: string; size?: number | null; nullable: boolean; defaultValue?: string; originalName?: string; deleted: boolean; remarks?: string; identity?: boolean | null };
export type IndexDesign = { name: string; columns: string[]; unique: boolean; originalName?: string; deleted: boolean };
export type TableDesignRequest = { schemaName?: string; tableName: string; columns: ColumnDesign[]; indexes: IndexDesign[]; primaryKeys: string[]; structureVersion: string; confirmation?: string };
export type TableDesignResponse = { sql: string[]; message: string };
export type TableLifecycleOperation = 'CREATE' | 'RENAME' | 'DROP';
export type TableLifecycleRequest = {
  operation: TableLifecycleOperation;
  schemaName?: string;
  tableName: string;
  newTableName?: string;
  columns?: ColumnDesign[];
  indexes?: IndexDesign[];
  primaryKeys?: string[];
  structureVersion?: string;
  confirmation?: string;
};
export type ObjectStructure = DbObject;
/** 表关系（JOIN 补全的知识来源），见 tableRelations.ts。两侧已按 (表, 列) 规范化排序。 */
export type TableRelationPair = { leftTable: string; leftColumn: string; rightTable: string; rightColumn: string };
export type TableRelationStatus = 'CONFIRMED' | 'REJECTED';
export type TableRelationSource = 'HISTORY' | 'NAMING' | 'MANUAL';
export type TableRelation = TableRelationPair & { status: TableRelationStatus; source: TableRelationSource; decidedBy?: string | null; decidedAt?: string | null };
export type MinedTableRelation = TableRelationPair & { hits: number; lastUsedAt?: string | null };
export type TableRelationsResponse = { decided: TableRelation[]; mined: MinedTableRelation[]; scannedStatements: number };
/** primaryKeys：主键列（按键序），JOIN 条件推断用；旧后端没有这个字段。 */
export type ObjectColumns = Omit<DbObject, 'indexes'> & { primaryKeys?: string[] };
export type Metadata = {
  schemas: string[];
  currentSchema: string;
  selectedSchema: string;
  namespaceKind?: 'SCHEMA' | 'CATALOG';
  objects: DbObject[];
  totalObjects: number;
  totalObjectsExact?: boolean;
  page: number;
  pageSize: number;
  hasMore: boolean;
  cachedAt?: string;
  cacheHit?: boolean;
};
export type ResultColumnSource = { connectionId: number; schemaName?: string | null; tableName: string; columnName: string };
export type ResultColumn = { key: string; label: string; typeName: string; source?: ResultColumnSource | null };
export type SqlSortDirection = 'ASC' | 'DESC';
/** 服务端生效的列筛选；语义与前端一致（按文本、忽略大小写、NULL 等同空串）。 */
export type SqlResultFilterRequest = { column: string; operator: string; value?: string | null };
/** 服务端生效的排序：下推进 SQL 之后回传，界面据此在正确的列头上画箭头。 */
export type SqlResultSort = { column: string; direction: SqlSortDirection };
export type SqlPageInfo = {
  connectionId: number;
  schemaName?: string;
  offset: number;
  requestedPageSize: number;
  effectivePageSize: number;
  hasMore: boolean;
  previousOffsets?: number[];
  sortColumn?: string | null;
  sortDirection?: SqlSortDirection | null;
  filters?: SqlResultFilterRequest[] | null;
};
export type SqlResultSourceTable = { nameParts: string[] };
export type SqlResult = {
  columns: ResultColumn[];
  rows: unknown[][];
  affectedRows: number;
  elapsedMs: number;
  resultSet: boolean;
  maxRows?: number;
  truncated?: boolean;
  page?: SqlPageInfo | null;
  sourceTable?: SqlResultSourceTable | null;
  /** 单表来源且有稳定行定位字段时随结果下发，见 resultEditing.ts。 */
  edit?: import('./resultEditing').ResultEditInfo | null;
};
export type SqlPageNavigation = {
  offset: number;
  pageSize: number;
  previousOffsets: number[];
  /** 服务端排序；翻页时要原样带上，否则翻一页顺序就变了。 */
  sort?: SqlResultSort | null;
  /** 服务端筛选；同样要跟着翻页走。 */
  filters?: SqlResultFilterRequest[] | null;
};
export type SqlStatementResult = { queryParameters?: import('./sqlParameters').SqlParameterValues; index: number; sql: string; startOffset: number; endOffset: number; status: 'SUCCESS' | 'FAILED'; errorMessage?: string | null; result: SqlResult };
export type SqlScriptResult = { status: 'SUCCESS' | 'FAILED'; elapsedMs: number; executedCount: number; results: SqlStatementResult[]; metadataChanged?: boolean; transactionMessage?: string; notices?: string[] };
export type BackupScope = 'DATABASE' | 'SCHEMA' | 'TABLES';
export type LegacyBackupScope = BackupScope | 'TABLE';
export type BackupMethod = 'SQL' | 'MYSQLDUMP' | 'ORACLE_EXP' | 'PG_DUMP';
export type BackupTargetItem = { name: string; current?: boolean };
export type BackupTargetPage = {
  namespaceKind?: 'SCHEMA' | 'CATALOG';
  currentNamespace?: string;
  namespaceName?: string;
  items: BackupTargetItem[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  totalExact?: boolean;
};
export type BackupTargetQuery = { keyword?: string; page: number; pageSize: number; refresh?: boolean };
export type BackupTableTargetQuery = BackupTargetQuery & { namespaceName: string };
export type BackupSchedulePreview = { cron?: string; zoneId: string; nextRuns: string[] };
export type BackupEditorRequest = {
  requestId: string | number;
  target: ActiveTable;
  name?: string;
};
export type BackupTask = {
  id: number;
  name: string;
  connectionId: number;
  scope: LegacyBackupScope;
  schemaName?: string;
  tableNames?: string[];
  /** @deprecated Compatibility field returned by older servers. */
  tableName?: string;
  backupMethod?: BackupMethod | string;
  toolPath?: string;
  extraArgs?: string;
  nativeConnectName?: string;
  cron?: string;
  enabled: boolean;
  lastStatus?: string;
  lastMessage?: string;
  lastFilePath?: string;
  lastFileSize?: number;
  lastRunAt?: string;
  /** 任务上保存的执行时区；为空表示是旧任务，实际按服务端默认时区触发。 */
  scheduleZone?: string;
  /** 后端计算出的生效时区，旧任务会回落到服务端默认时区。 */
  zoneId?: string;
  nextRunAt?: string;
  retentionDays?: number;
  retentionCount?: number;
  storageProfileId?: number;
  storageProfileName?: string;
  storageType?: StorageType | 'LOCAL';
  lastStorageType?: StorageType | 'LOCAL';
  lastStorageProfileId?: number;
  lastStorageObjectKey?: string;
  lastFileAvailable?: boolean;
};
/**
 * 一次备份校验的结果。
 *
 * checksumMatches 是唯一的硬结论：与备份当时记下的 SHA-256 一致，说明文件逐字节没变
 * （远端存储的话，顺带证明它还取得回来）。looksComplete 只是文本备份尾部的形状提示。
 */
export type BackupVerification = {
  historyId: number;
  readable: boolean;
  checksumMatches: boolean;
  sizeMatches: boolean;
  looksComplete?: boolean | null;
  bytesRead: number;
  recordedSize?: number | null;
  checksum?: string | null;
  recordedChecksum?: string | null;
  elapsedMs: number;
  message: string;
};

export type BackupHistory = {
  id: number;
  taskId: number;
  connectionId: number;
  status: string;
  message?: string;
  filePath?: string;
  fileSize?: number;
  startedAt?: string;
  finishedAt?: string;
  fileFormat?: RestoreFileFormat;
  backupMethod?: BackupMethod | string;
  sourceDbType?: string;
  checksumSha256?: string;
  phase?: string;
  progressCurrent?: number;
  progressTotal?: number;
  cancelRequested?: boolean;
  storageType?: StorageType | 'LOCAL';
  storageProfileId?: number;
  storageProfileName?: string;
  storageObjectKey?: string;
  stagingExpiresAt?: string;
  fileAvailable?: boolean;
  stagingAvailable?: boolean;
};
export type BackupHistoryPage = { items: BackupHistory[]; page: number; pageSize: number; hasMore: boolean };
export type BackupTaskForm = {
  name: string;
  scope: BackupScope;
  schemaName?: string;
  tableNames?: string[];
  /** @deprecated Sent for one release so an older backend can still read a single-table task. */
  tableName?: string;
  backupMethod?: BackupMethod | string;
  toolPath?: string;
  extraArgs?: string;
  nativeConnectName?: string;
  cron?: string;
  scheduleZone?: string;
  enabled: boolean;
  retentionDays?: number;
  retentionCount?: number;
  storageProfileId?: number;
};
export type StorageType = 'SMB' | 'NFS' | 'FTP' | 'SFTP';
export type StorageProfile = {
  id: number;
  name: string;
  type: StorageType;
  host: string;
  port: number;
  basePath?: string;
  username?: string;
  passwordConfigured: boolean;
  smbShare?: string;
  smbDomain?: string;
  nfsExportPath?: string;
  nfsUid?: number;
  nfsGid?: number;
  nfsGroups: number[];
  ftpTlsMode?: 'NONE' | 'EXPLICIT';
  sftpAuthMode?: 'PASSWORD' | 'PRIVATE_KEY';
  privateKeyConfigured: boolean;
  privateKeyPassphraseConfigured: boolean;
  serverFingerprint?: string;
  skipServerVerification: boolean;
  enabled: boolean;
  lastTestStatus?: string;
  lastTestMessage?: string;
  lastTestedAt?: string;
  taskReferences: number;
  historyReferences: number;
};
export type StorageProfileRequest = {
  name: string;
  type: StorageType;
  host: string;
  port?: number;
  basePath?: string;
  username?: string;
  password?: string;
  smbShare?: string;
  smbDomain?: string;
  nfsExportPath?: string;
  nfsUid?: number;
  nfsGid?: number;
  nfsGroups?: number[];
  ftpTlsMode?: 'NONE' | 'EXPLICIT';
  sftpAuthMode?: 'PASSWORD' | 'PRIVATE_KEY';
  privateKey?: string;
  privateKeyPassphrase?: string;
  serverFingerprint?: string;
  skipServerVerification: boolean;
  enabled: boolean;
};
export type StorageTestResponse = { ok: boolean; message: string };
export type BackupRunResponse = { task: BackupTask; execution: BackupHistory };
export type BackupTaskPage = { items: BackupTask[]; page: number; pageSize: number; hasMore: boolean };
export type RestoreFileFormat = 'SQL' | 'MYSQLDUMP' | 'ORACLE_DMP' | 'PG_DUMP';
export type RestoreConflictMode = 'SAFE' | 'OVERWRITE' | 'APPEND';
export type RestoreSourceRef = { kind: 'HISTORY' | 'UPLOAD'; id: number };
export type RestoreUpload = {
  id: number;
  originalName: string;
  filePath: string;
  fileSize: number;
  checksumSha256: string;
  fileFormat: RestoreFileFormat;
  sourceDbType?: string;
  createdAt: string;
  expiresAt: string;
};
export type RestorePreflight = {
  valid: boolean;
  planToken?: string;
  fileFormat: RestoreFileFormat;
  sourceDbType: string;
  targetDbType: string;
  statementCount: number;
  namespaces: string[];
  tables: string[];
  warnings: string[];
  errors: string[];
};
export type RestoreJob = {
  id: number;
  sourceKind: string;
  sourceId: number;
  sourceName?: string;
  fileFormat: RestoreFileFormat;
  sourceDbType?: string;
  targetConnectionId: number;
  targetDbType: string;
  conflictMode: RestoreConflictMode;
  status: string;
  phase?: string;
  progressCurrent?: number;
  progressTotal?: number;
  message?: string;
  cancelRequested?: boolean;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
};
export type RestoreJobPage = { items: RestoreJob[]; page: number; pageSize: number; hasMore: boolean };
export type ActiveOperations = { backups: BackupHistory[]; restores: RestoreJob[]; sqlFiles: SqlFileExecution[]; exports?: ScheduledExportRun[] };
export type NativeToolStatus = {
  tool: 'MYSQLDUMP' | 'MYSQL' | 'ORACLE_EXP' | 'ORACLE_IMP' | 'PG_DUMP' | 'PG_RESTORE';
  displayName: string;
  available: boolean;
  resolvedPath?: string;
  version?: string;
  source?: string;
  message?: string;
};
export type NativeToolsResponse = { detectedAt: string; tools: NativeToolStatus[] };
export type ActiveTable = { schemaName?: string; tableName: string };
export type TableColumn = { name: string; typeName: string; jdbcType: number; nullable: boolean; editable?: boolean; truncated?: boolean };
export type TableRow = { id: string; values: Record<string, unknown>; original?: Record<string, unknown>; keyToken?: string; touchedColumns?: string[]; deleted?: boolean; inserted?: boolean };
export type TableData = { columns: TableColumn[]; rows: Record<string, unknown>[]; rowKeyTokens?: string[]; keyColumns: string[]; editable: boolean; navigationMode: 'KEYSET' | 'OFFSET'; nextCursor?: string | null; hasMore: boolean };
export type CompletionCatalog = { namespaceKind?: 'SCHEMA' | 'CATALOG'; selectedSchema?: string; objects: DbObject[]; hasMore?: boolean };
export type RowChange = { type: 'INSERT' | 'UPDATE' | 'DELETE'; keyToken?: string; values?: Record<string, unknown>; originalValues?: Record<string, unknown> };
export type ConnectionForm = {
  name: string;
  dbType: string;
  jdbcUrl: string;
  username: string;
  password: string;
  environment: string;
  readonly: boolean;
  groupName: string;
  /** 逗号分隔，提交给后端时由后端规范化。 */
  tags: string;
  defaultSchema: string;
  initSql: string;
  description: string;
  ssh: ConnectionSshForm;
};
/** 三个密钥字段沿用数据库密码的约定：****** 表示沿用已保存的值，空串表示清除。 */
export type ConnectionSshForm = {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  authMode: ConnectionSshAuthMode;
  password: string;
  privateKey: string;
  passphrase: string;
  serverFingerprint: string;
  skipHostKeyCheck: boolean;
};
export type WorkspaceStatusKind = 'idle' | 'loading' | 'success' | 'info' | 'error';
export type WorkspaceStatus = { kind: WorkspaceStatusKind; text: string; detail?: string };
export type SqlTab = {
  /**
   * 标签页的种类：缺省是查询窗口；'command' 是独立的命令窗口 —— 执行一律交给后台逐条跑，
   * 结果区只有滚动日志（见 commandWindow.ts）。
   */
  kind?: 'command';
  /**
   * 这个标签绑定的连接。标签不再按连接分组：所有连接的标签平铺在一条上，切到哪个标签就用哪个标签的
   * 连接与 Schema（App 的 selected 跟着当前标签走）。缺省只出现在升级前的会话里，元数据加载后补上。
   */
  connectionId?: number;
  /** Generated migration scripts keep their target namespace. */
  executionSchema?: string;
  parameters?: import('./sqlParameters').SqlParameterDefinition[];
  id: string;
  title: string;
  sql: string;
  dirty: boolean;
  results: SqlStatementResult[];
  activeResultKey?: string;
  message: string;
  statusKind?: WorkspaceStatusKind;
  /**
   * 整次请求失败（连接不上、被闸门拒绝、驱动报错）的完整原文。
   * 状态栏只有一行、会被截断且无法复制，所以结果区也要显示它。
   */
  errorDetail?: string;
  /** 这个标签页的语句分隔方式；没有就是默认的自动规则。见 scriptDelimiter.ts。 */
  delimiter?: import('./scriptDelimiter').SqlDelimiterSetting;
  /** 上一次执行时解析器顺带说明的事（被忽略的 SQL*Plus 指令、PROMPT 文本、按哪种方式分的段）。 */
  scriptNotices?: string[];
  /** 最近一次命令窗口运行；有它时结果区显示命令窗口日志。baseOffset 是提交的那段文字在编辑器里的起点。 */
  command?: { jobId: number; connectionId: number; baseOffset: number };
  /** 命令窗口的选项，按标签页记。 */
  commandOptions?: import('./commandWindow').CommandWindowOptions;
};
/** SQL 执行统计：同一批历史数据的另一个视角。 */
export type SqlHistoryStats = {
  days: number;
  summary: { total: number; failed: number; averageMs: number; slowestMs: number };
  slowest: SqlHistory[];
  failures: SqlHistoryGroup[];
  busiest: SqlHistoryGroup[];
};

export type SqlHistoryGroup = { text: string; hits: number; averageMs: number; lastSeenAt: string };

export type SqlHistory = { id: number; connectionId: number; sql: string; type: string; status: string; elapsedMs: number; errorMessage?: string; actor?: string; actorUserId?: number; createdAt: string };
export type SqlFileExecutionStatus = 'ANALYZING' | 'READY' | 'QUEUED' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
export type SqlFileTransaction = {
  mode: 'BATCH' | 'SCRIPT';
  endOfFileAction: 'COMMIT' | 'ROLLBACK';
  controlCount: number;
  opaqueCount: number;
  commitCount: number;
  rollbackCount: number;
  lastCommitIndex?: number;
  outcome: string;
  failedStartLine?: number;
  failedEndLine?: number;
};
export type SqlFileExecution = {
  transaction?: SqlFileTransaction;
  /** 非默认的分隔方式说明（如「独占行 !」）；默认规则时为 null。 */
  statementDelimiter?: string | null;
  id: number;
  connectionId: number;
  connectionName: string;
  targetDbType: string;
  fileName: string;
  fileSize: number;
  checksumSha256: string;
  detectedCharset?: string;
  status: SqlFileExecutionStatus;
  phase?: string;
  processedBytes: number;
  statementTotal?: number;
  statementCurrent: number;
  queryCount: number;
  mutationCount: number;
  ddlCount: number;
  unknownCount: number;
  successCount: number;
  queryRowCount: number;
  failedStatementIndex?: number;
  failedSqlPreview?: string;
  message?: string;
  metadataChanged: boolean;
  sessionChanged: boolean;
  cancelRequested: boolean;
  expiresAt: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  /** 语句成功但对象编译失败（Oracle 系 INVALID）的明细，每条一行。 */
  compilationErrors?: string[];
};
export type SqlFileExecutionPage = { items: SqlFileExecution[]; page: number; pageSize: number; hasMore: boolean };
export type SqlFileCandidate = {
  requestId: number;
  file: File;
  connection: Connection;
  /** 存在时表示这是一份要转成 INSERT 脚本的 CSV，而不是直接执行的 SQL 文件。 */
  /** 数据导入任务：目标表加源文件格式（CSV / Excel 走不同的上传端点）。 */
  dataImport?: { schemaName?: string; tableName: string; format: 'csv' | 'xlsx'; conflictMode?: 'INSERT' | 'SKIP' | 'UPSERT' };
};
export type SqlCompletionItem = { label: string; kind: string; insertText: string; detail: string };
export type ExportFormat = 'csv' | 'json' | 'sql' | 'xml' | 'markdown' | 'xlsx';
export type ResultExportRequest = {
  format: ExportFormat;
  columns: ResultColumn[];
  rows: unknown[][];
  options?: { dbType?: string; targetTableParts?: string[]; truncated?: boolean; maxRows?: number };
};
export type ResultExportStage = 'preparing' | 'serializing';
export type ResultExportMessage = { stage: ResultExportStage } | { blob: Blob } | { error: string };
export type ResultCopyFormat = 'sql' | 'pipe';
export type ImportFormat = 'csv' | 'json' | 'sql';
export type ImportResult = { rows: Record<string, unknown>[]; message: string };
export type ResultRow = {
  key: string;
  values: unknown[];
  /** 在本批结果里的原始下标，就地编辑用它定位行定位令牌。 */
  rowIndex: number;
  /** 该行未提交的修改，折在记录上让 shouldCellUpdate 能比较出来。 */
  edits?: Record<string, unknown>;
  /** 正在编辑的列名。 */
  editingColumn?: string;
};
export type EditableRow = TableRow;
export type RefreshConnectionsOptions = { retry?: boolean; preferredConnectionId?: number };

export type McpLimits = {
  defaultQueryRows: number;
  maxQueryRows: number;
  maxResultCells: number;
  maxResultTextChars: number;
  maxCellTextChars: number;
  maxSqlChars: number;
  queryTimeoutSeconds: number;
  metadataPageSize: number;
  maxMetadataPageSize: number;
  tablePageSize: number;
  maxTablePageSize: number;
  sessionTtlMinutes: number;
  maxScriptsPerConnection: number;
  executeTimeoutSeconds: number;
  /** db_export_query 单个文件的上限（KB），默认 1024。 */
  exportMaxKilobytes: number;
};
export type McpAccessLevel = 'READ_ONLY' | 'DATA_WRITE' | 'FULL';
/** 一条连接授权：连接与它的档位是一体的，分开存会出现「授了连接没档位」的中间态。 */
export type McpAgentGrant = { connectionId: number; accessLevel: McpAccessLevel };
export type McpAgent = {
  id: number;
  agentId: string;
  enabled: boolean;
  allowProduction: boolean;
  allowConnectionManagement: boolean;
  grants: McpAgentGrant[];
  createdAt: string;
  updatedAt: string;
};
export type McpConnectionOption = {
  id: number;
  name: string;
  dbType: string;
  environment: string;
  readonly: boolean;
};
export type McpConfig = {
  enabled: boolean;
  endpointPath: string;
  allowedOrigins: string[];
  limits: McpLimits;
  agents: McpAgent[];
  connections: McpConnectionOption[];
};
export type McpCredential = { agent: McpAgent; credential: string };

export type AuditEvent = {
  id: number;
  actor: string;
  action: string;
  target?: string;
  detail?: string;
  detailTruncated: boolean;
  remoteAddress?: string;
  forwardedFor?: string;
  userAgent?: string;
  requestId?: string;
  createdAt: string;
};

export type AuditEventPage = { items: AuditEvent[]; page: number; pageSize: number; hasMore: boolean };

export type AuditFacets = { actors: string[]; actions: string[] };
/** ER 图数据。只包含参与关系的列，完整列定义在对象详情里。 */
export type DiagramColumn = {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  foreignKey: boolean;
};
export type DiagramTable = {
  schemaName: string;
  name: string;
  keyColumns: DiagramColumn[];
  columnCount: number;
};
export type DiagramRelation = {
  constraintName: string | null;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
};
export type SchemaDiagram = {
  schemaName: string;
  tables: DiagramTable[];
  relations: DiagramRelation[];
  totalTables: number;
  truncated: boolean;
};

export type AuditChainStatus = { valid: boolean; checkedEvents: number; firstInvalidId?: number; anchorHash?: string; headHash?: string; complete: boolean; nextId?: number };
export type AuditAlertStatus = { enabled: boolean; webhookConfigured: boolean; signed: boolean; cooldownSeconds: number; actions: string[] };

export type SqlTransactionScriptResult = SqlScriptResult & {
  transaction: import("./sqlTransaction").SqlTransaction;
};

export type SchemaDiffStatus = 'ONLY_IN_SOURCE' | 'ONLY_IN_TARGET' | 'DIFFERENT' | 'IDENTICAL';
export type SchemaDiffChange = 'ADDED' | 'REMOVED' | 'CHANGED';
export type SchemaDiffRequest = {
  sourceConnectionId: number;
  sourceSchema?: string;
  targetConnectionId: number;
  targetSchema?: string;
  tables: string[];
  includeDrops: boolean;
};
export type SchemaDiffEndpoint = { connectionId: number; connectionName: string; dbType: string; schemaName: string };
/** 差异方向一律以源端为准：ADDED 表示源端有而目标端没有。 */
export type SchemaDiffItem = {
  category: string;
  name: string;
  change: SchemaDiffChange;
  source?: string;
  target?: string;
};
export type SchemaDiffTable = {
  tableName: string;
  status: SchemaDiffStatus;
  items: SchemaDiffItem[];
  migration: string[];
};
export type SchemaDiffSummary = { onlyInSource: number; onlyInTarget: number; different: number; identical: number };
export type SchemaDiffResponse = {
  source: SchemaDiffEndpoint;
  target: SchemaDiffEndpoint;
  summary: SchemaDiffSummary;
  tables: SchemaDiffTable[];
  migration: string[];
  warnings: string[];
};

/** 数据对比：差异方向同样以源端为准。 */
export type DataDiffChange = 'ONLY_IN_SOURCE' | 'ONLY_IN_TARGET' | 'DIFFERENT';
/** 时间线上的一条结构快照。capturedAt 到 lastSeenAt 是这个结构存在的区间。 */
export type SchemaSnapshotSummary = {
  id: number;
  connectionId: number;
  schemaName: string;
  label?: string | null;
  tableCount: number;
  checksum: string;
  capturedBy?: string | null;
  capturedAt: string;
  lastSeenAt: string;
};
/** changed 为 false 表示结构与上一份完全一致，这次没有新建快照。 */
export type SchemaSnapshotCaptureResponse = {
  snapshot: SchemaSnapshotSummary;
  changed: boolean;
  warnings: string[];
};
export type SchemaDriftTable = { tableName: string; status: SchemaDiffStatus; items: SchemaDiffItem[] };
/** 本工具在漂移窗口内做过的结构变更。为空只说明「不是从这里改的」。 */
export type SchemaDriftAudit = { at: string; actor?: string | null; action: string; target?: string | null; detail?: string | null };
export type SchemaDriftResponse = {
  baseline: SchemaSnapshotSummary;
  target?: SchemaSnapshotSummary | null;
  targetLabel: string;
  summary: SchemaDiffSummary;
  tables: SchemaDriftTable[];
  auditEvents: SchemaDriftAudit[];
  warnings: string[];
};
export type SchemaSnapshotTarget = {
  id: number;
  connectionId: number;
  schemaName: string;
  cron: string;
  scheduleZone?: string | null;
  zoneId: string;
  enabled: boolean;
  keepSnapshots: number;
  lastRunAt?: string | null;
  lastStatus?: string | null;
  lastMessage?: string | null;
};

export type DataSearchRequest = {
  connectionId: number;
  schemaName?: string;
  keyword: string;
  /** CONTAINS（默认）或 EQUALS。比较一律先把列转成文本，与结果表格的筛选同一套语义。 */
  mode: 'CONTAINS' | 'EQUALS';
  maxTables?: number;
  rowsPerTable?: number;
  budgetSeconds?: number;
};
/** 一列上的命中；rows 是样本内的命中行数，不是全表的。 */
export type DataSearchColumnHit = { column: string; rows: number; sample: string };
export type DataSearchTableHit = {
  schemaName?: string;
  tableName: string;
  /** 取回的样本行数。 */
  matchedRows: number;
  /** 样本之外还有更多命中行。 */
  truncated: boolean;
  columns: DataSearchColumnHit[];
  /** 这次命中对应的查询，可直接送进 SQL 工作台复现。 */
  sql: string;
};
export type DataSearchResponse = {
  keyword: string;
  schemaName?: string;
  scannedTables: number;
  totalTables: number;
  matchedTables: number;
  /** 扫描是否跑完。为 false 时 stopReason 说明卡在哪一条上限上。 */
  complete: boolean;
  stopReason?: string;
  tables: DataSearchTableHit[];
  warnings: string[];
};

export type DataDiffRequest = {
  sourceConnectionId: number;
  sourceSchema?: string;
  sourceTable: string;
  targetConnectionId: number;
  targetSchema?: string;
  /** 留空表示与源表同名。 */
  targetTable?: string;
  /** 用于匹配行的字段；留空时用主键。 */
  keyColumns: string[];
  /** 是否为「只在目标端存在」的行生成 DELETE。默认不生成。 */
  includeDeletes: boolean;
};
export type DataDiffRow = {
  key: string[];
  change: DataDiffChange;
  /** 值不同的列；仅 DIFFERENT 有内容。 */
  columns: string[];
  sourceValues: (string | null)[];
  targetValues: (string | null)[];
};
export type DataDiffSummary = { onlyInSource: number; onlyInTarget: number; different: number; identical: number };
export type DataDiffResponse = {
  source: SchemaDiffEndpoint;
  target: SchemaDiffEndpoint;
  sourceTable: string;
  targetTable: string;
  keyColumns: string[];
  columns: string[];
  summary: DataDiffSummary;
  rows: DataDiffRow[];
  script: string[];
  /** 差异条数触顶：脚本只覆盖了前一部分。 */
  truncated: boolean;
  warnings: string[];
};

export type AiProvider = 'ANTHROPIC' | 'OPENAI_COMPATIBLE';
export type AiEffort = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' | 'MAX';
/** 一条连接允许发给模型的内容范围；默认 NONE，没授权就连表名都取不到。 */
export type AiSchemaSharing = 'NONE' | 'STRUCTURE' | 'STRUCTURE_AND_SAMPLE';

export type AiSettings = {
  enabled: boolean;
  provider: AiProvider;
  baseUrl?: string | null;
  model: string;
  effort: AiEffort;
  /** 后端只说 Key 配没配，永远不回传密文。 */
  apiKeyConfigured: boolean;
  /** 每天全站的 token 上限，0 表示不限制。 */
  dailyTokenBudget: number;
  /** 每天每人的 token 上限，0 表示不限制。 */
  userDailyTokenBudget: number;
};

/** token 用量与预算。额度按服务器本地自然日计，跨零点清零。 */
export type AiUsage = {
  dailyTokenBudget: number;
  userDailyTokenBudget: number;
  usedToday: number;
  usedTodayByCaller: number;
  days: number;
  daily: AiUsageDay[];
  actors: AiUsageActor[];
};

export type AiUsageDay = {
  day: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
};

export type AiUsageActor = { actor: string; requests: number; tokens: number };

export type AiConnectionPolicy = {
  connectionId: number;
  connectionName: string;
  dbType: string;
  environment: string;
  production: boolean;
  sharing: AiSchemaSharing;
  sampleRowLimit: number;
};

/** 从表注释推出的候选词条；管理员挑选后并入词典，不会自动落库。 */
export type AiGlossarySuggestion = {
  term: string;
  aliases: string[];
  objectNames: string[];
  description?: string | null;
  usageCount: number;
};

export type AiGlossarySuggestions = {
  suggestions: AiGlossarySuggestion[];
  /** 连注释都没有的对象：给不出候选词，但正是 AI 最找不到的那批。 */
  uncommentedObjects: string[];
};

/** AI 搜过、这个库里什么都没搜到的业务词。注释推不出的那半份词典只能从真实提问里采。 */
export type AiGlossaryGap = {
  term: string;
  hits: number;
  lastSeenAt?: string | null;
};

export type AiGlossaryEntry = {
  id: number;
  term: string;
  aliases: string[];
  objectNames: string[];
  description?: string | null;
};

/**
 * 一次执行计划的现场：跑的是哪条 SQL、计划长什么样、确定性规则已经看出了什么。
 *
 * findings 来自 explainInsights.ts，一并发过去是为了让模型在它们之上解释与给建议，
 * 而不是重新判断一遍「这是不是全表扫描」。
 */
export type AiExecutionPlan = { sql: string; plan: string; findings?: string | null };

export type AiGroundingReference = {
  kind: 'TABLE' | 'COLUMN' | 'FOREIGN_KEY' | 'QUERY_HISTORY';
  label: string;
  detail?: string | null;
};

export type AiGroundingReport = {
  validated: boolean;
  validationMessage: string;
  references: AiGroundingReference[];
};

/** 一次执行失败的现场；SQL 与错误原文在后端按不可信数据框定后才进入模型。 */
export type AiExecutionFailure = {
  sql: string;
  errorMessage: string;
};

/** 一次执行成功但结果可疑的现场；只带计数，不带数据行。 */
export type AiExecutionOutcome = {
  sql: string;
  shape: string;
};

export type AiChatMessage = {
  role: 'USER' | 'ASSISTANT';
  text: string;
  grounding?: AiGroundingReport | null;
  /** 这一轮是反问时带上问题与可点选项。 */
  question?: AiClarifyQuestion | null;
};

/**
 * 模型的反问。
 *
 * 选项可以为空：「你指哪张客户表」给得出选项，「这个订单号是多少」给不出，
 * 强行要求只会让模型编造几个。
 */
export type AiClarifyQuestion = {
  question: string;
  options: { label: string; detail?: string | null }[];
};

export type AiConversation = {
  id: string;
  connectionId: number;
  schemaName: string;
  messages: AiChatMessage[];
};

export type AiProbeResult = {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  message: string;
};

/** AI 可用性快照：功能开没开、哪些连接被授权了。不含任何配置细节。 */
export type AiStatus = { enabled: boolean; sharedConnectionIds: number[]; sampledConnectionIds: number[] };

/** 一条定时导出任务。`zoneId` 是后端算出的生效时区，`scheduleZone` 为空时回落到服务端默认值。 */
export type ScheduledExportTask = {
  id: number;
  connectionId: number;
  name: string;
  sql: string;
  exportFormat: string;
  cron: string;
  scheduleZone?: string;
  zoneId?: string;
  enabled: boolean;
  productionConfirmed: boolean;
  lastRunAt?: string;
  lastStatus?: string;
  lastMessage?: string;
  lastFile?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ScheduledExportResponse = {
  task: ScheduledExportTask;
  nextRunAt?: string;
};

export type ScheduledExportRequest = {
  connectionId: number;
  name: string;
  sql: string;
  exportFormat: string;
  cron: string;
  scheduleZone?: string;
  enabled: boolean;
  productionConfirmation?: string;
};

/** 一条连接的远程连接池状态。`tunnelAlive` 为 null 表示这条连接没有走 SSH 隧道。 */
export type ConnectionPoolStatus = {
  connectionId: number;
  connectionName: string;
  total: number;
  active: number;
  idle: number;
  waiting: number;
  maxPoolSize: number;
  pendingBorrows: number;
  idleMillis: number;
  tunnelAlive: boolean | null;
};

export type ConnectionPoolOverview = {
  pools: ConnectionPoolStatus[];
  capacity: number;
};

export type ConnectionPoolSettings = {
  maximumPoolSize: number;
};

export type ScheduledExportRun = {
  id: string; taskId: number; connectionId: number; taskName: string; status: string; message: string;
  startedAt: string; finishedAt?: string; fileName?: string; fileSize: number; downloadable: boolean;
};

/** 对象定义批量导出。kind 是 TABLE 或 SchemaObjectKind 之一；非表对象带 objectKey。 */
export type SchemaExportCandidate = { kind: string; name: string; displayName: string; objectKey: string | null };
export type SchemaExportCandidates = {
  schemaName: string; objects: SchemaExportCandidate[]; truncated: boolean; warnings: string[];
  /** 这次查过的对象类型（含 0 个的）；旧后端没有这个字段。 */
  kinds?: string[];
  /** 触到每类上限的类型：其余对象要按名称到数据库搜索才列得出来。 */
  truncatedKinds?: string[];
};
export type SchemaExportItem = { order: number; kind: string; name: string; dependsOn: string[] };
export type SchemaExportResponse = {
  schemaName: string;
  script: string;
  items: SchemaExportItem[];
  cycles: string[][];
  warnings: string[];
  failed: number;
};

/** 命令窗口：一次运行的日志行与轮询结果（见后端 SqlFileExecutionService.CommandView）。 */
export type SqlCommandLogKind = 'INFO' | 'STATEMENT' | 'RESULT' | 'OUTPUT' | 'PROMPT' | 'ERROR' | 'COMPILE';
export type SqlCommandLogEntry = {
  seq: number;
  kind: SqlCommandLogKind;
  statementIndex?: number | null;
  startLine?: number | null;
  endLine?: number | null;
  elapsedMs?: number | null;
  text: string;
};
export type SqlCommandView = {
  job: SqlFileExecution;
  command: { jobId: number; onError: 'STOP' | 'CONTINUE'; failedCount: number; firstFailedIndex?: number | null; logCount: number; logTruncated: boolean };
  entries: SqlCommandLogEntry[];
  hasMore: boolean;
};

/** 异构数据库完整迁移与标准制品（.mddpkg）。 */
export type MigrationMode = 'ONLINE_DIRECT' | 'EXPORT_ARTIFACT' | 'IMPORT_ARTIFACT';
export type MigrationConflictMode = 'FAIL' | 'SKIP' | 'TRUNCATE_AND_LOAD' | 'DROP_AND_RECREATE';
export type IdentifierCasePolicy = 'PRESERVE' | 'LOWER' | 'UPPER';
export type MigrationVerifyLevel = 'L1_COUNT' | 'L2_AGGREGATE' | 'L3_FULL_HASH';

export type MigrationOptions = {
  identifierCasePolicy: IdentifierCasePolicy;
  conflictMode: MigrationConflictMode;
  includeData: boolean;
  includeIndexes: boolean;
  includeForeignKeys: boolean;
  includeCheckConstraints: boolean;
  includeComments: boolean;
  includeSequences: boolean;
  includeProgramObjects: boolean;
  createTargetSchemaIfMissing: boolean;
  caseSensitiveCollation: boolean;
  timezonePolicy: 'UTC' | 'LOCAL';
  emptyStringToOraclePolicy: 'FAIL' | 'ALLOW_NULL' | 'SPACE_PLACEHOLDER';
  pgNulBytePolicy: 'FAIL' | 'STRIP';
  unboundedNumberPrecision: number;
  unboundedNumberScale: number;
  useOracleScnSnapshot: boolean;
  verifyAfterMigration: boolean;
  verifyLevel: MigrationVerifyLevel;
  concurrency: number;
  selectedTables: string[];
  selectedProgramObjects: string[];
  columnTypeOverrides: Record<string, string>;
  programObjectOverrides: Record<string, string>;
  tableNameMapping: Record<string, string>;
  storageProfileId?: number | null;
  artifactName?: string | null;
};

export type AssessmentFinding = {
  severity: 'OK' | 'WARNING' | 'BLOCKER' | string;
  code: string;
  objectKind: string;
  objectName: string;
  columnName?: string | null;
  message: string;
  suggestion?: string | null;
};

export type ColumnMappingPreview = {
  sourceName: string;
  targetName: string;
  sourceNativeType: string;
  canonicalType: string;
  targetType: string;
  nullable: boolean;
  overridden: boolean;
  lob: boolean;
  severity: string;
  note?: string | null;
};

export type TableAssessment = {
  tableId: string;
  sourceName: string;
  targetName: string;
  estimatedRows?: number | null;
  estimatedBytes?: number | null;
  columnCount?: number;
  detailsDeferred?: boolean;
  hasLobColumns: boolean;
  hasPrimaryKey: boolean;
  primaryKeyColumns: string[];
  indexCount: number;
  foreignKeyCount: number;
  checkConstraintCount: number;
  columns: ColumnMappingPreview[];
  createTableSql: string[];
  postDataSql: string[];
  sequenceSyncSql: string[];
  findings: AssessmentFinding[];
};

export type ProgramObjectAssessment = {
  key: string;
  kind: string;
  sourceName: string;
  targetName: string;
  translationMode: string;
  sourceSql: string;
  targetSql: string;
  aiAssisted: boolean;
  dependencies: string[];
  findings: AssessmentFinding[];
};

export type MigrationAssessmentSummary = {
  tableCount: number;
  sequenceCount: number;
  programObjectCount: number;
  estimatedTotalRows: number;
  estimatedTotalBytes: number;
  okCount: number;
  warningCount: number;
  blockerCount: number;
  hasLobTables: boolean;
};

export type MigrationAssessmentResponse = {
  planToken: string;
  mode: MigrationMode;
  sourceDbType: string;
  sourceVersion?: string | null;
  sourceSchema?: string | null;
  targetDbType?: string | null;
  targetSchema?: string | null;
  targetSchemaExists?: boolean | null;
  createSchemaSql?: string[];
  sameFamily: boolean;
  canExecute: boolean;
  aiTranslationAvailable: boolean;
  summary: MigrationAssessmentSummary;
  tables: TableAssessment[];
  programObjects: ProgramObjectAssessment[];
  globalFindings: AssessmentFinding[];
  effectiveOptions: MigrationOptions;
};

export type AiTranslateObjectResponse = {
  objectKey: string;
  targetSql: string;
  compiled: boolean;
  compileMessage: string;
  notes: string[];
};

export type MigrationArtifact = {
  id: number;
  name: string;
  filePath: string;
  storageProfileId?: number | null;
  remotePath?: string | null;
  fileSize: number;
  checksum: string;
  sourceDbType: string;
  sourceVersion?: string | null;
  sourceSchema?: string | null;
  formatVersion: number;
  tableCount: number;
  totalRows: number;
  totalBytes: number;
  createdAt: string;
  expiresAt?: string | null;
};

export type MigrationJob = {
  id: number;
  mode: MigrationMode;
  sourceKind: string;
  sourceConnectionId?: number | null;
  sourceArtifactId?: number | null;
  sourceDbType: string;
  sourceSchema?: string | null;
  targetConnectionId?: number | null;
  targetDbType?: string | null;
  targetSchema?: string | null;
  outputArtifactId?: number | null;
  conflictMode: string;
  snapshotToken?: string | null;
  status: string;
  phase: string;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  totalRows: number;
  migratedRows: number;
  migratedBytes: number;
  verifyStatus: string;
  verifyReportJson?: string | null;
  message?: string | null;
  cancelRequested: boolean;
  actor?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
};

export type MigrationItem = {
  id: number;
  jobId: number;
  itemKind: string;
  sourceName: string;
  targetName: string;
  tableId?: string | null;
  executionOrder: number;
  status: string;
  sourceRows: number;
  migratedRows: number;
  migratedBytes: number;
  totalParts: number;
  completedParts: number;
  verifyStatus: string;
  errorMessage?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
};

export type MigrationJobDetail = {
  job: MigrationJob;
  items: MigrationItem[];
  sourceArtifact?: MigrationArtifact | null;
  outputArtifact?: MigrationArtifact | null;
};

export type TableVerificationResult = {
  tableId: string;
  sourceName: string;
  targetName: string;
  status: string;
  level: string;
  sourceRowCount: number;
  targetRowCount: number;
  rowCountMatch: boolean;
  aggregateMatch: boolean;
  multisetHashMatch?: boolean | null;
  sourceLobBytes: number;
  targetLobBytes: number;
  sourceHashHex?: string | null;
  targetHashHex?: string | null;
  mismatches: string[];
  elapsedMs: number;
};

export type MigrationVerificationReport = {
  jobId: number;
  verifyMode: string;
  verifyLevel: string;
  overallStatus: string;
  totalTables: number;
  passedTables: number;
  failedTables: number;
  skippedTables: number;
  totalRowsVerified: number;
  totalLobBytesVerified: number;
  verifiedAt: string;
  tables: TableVerificationResult[];
  notes: string[];
};

export type AccessTokenScope = 'LISTED' | 'ALL';

export type AccessTokenItem = {
  id: string;
  userId: number;
  username?: string | null;
  displayName?: string | null;
  name: string;
  connectionScope: AccessTokenScope;
  connectionIds: number[];
  expiresAt: string;
  lastUsedAt?: string | null;
  lastUsedIp?: string | null;
  revokedAt?: string | null;
  createdAt: string;
  active: boolean;
};

export type CreatedAccessToken = {
  tokenInfo: AccessTokenItem;
  token: string;
};

export type TokenConnectionOption = {
  id: number;
  name: string;
  dbType: string;
  environment: string;
  shared: boolean;
};
