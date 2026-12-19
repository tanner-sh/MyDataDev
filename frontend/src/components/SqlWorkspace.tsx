import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Divider, Dropdown, Empty, Input, Layout, Popover, Segmented, Select, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { BookOutlined, BranchesOutlined, CheckOutlined, CloseCircleFilled, CodeOutlined, CopyOutlined, DownOutlined, ExportOutlined, FileTextOutlined, FormatPainterOutlined, FullscreenExitOutlined, FullscreenOutlined, FundProjectionScreenOutlined, HistoryOutlined, InfoCircleOutlined, MoreOutlined, PlayCircleOutlined, ProfileOutlined, SaveOutlined, StopOutlined, UpOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import type { Connection, ExportFormat, SqlCommandView, SqlPageNavigation, SqlStatementResult, SqlTab, WorkspaceStatus } from '../types';
import { ResultGrid } from './ResultGrid';
import { PaneResizer } from './PaneResizer';
import { WorkspaceStatusBar } from './WorkspaceStatusBar';
import { SqlEditorSurface } from './SqlEditorSurface';
import { ExplainInsightsPanel } from './ExplainInsightsPanel';
import { nextResultPaneMode, sqlStatementResultLabel, type ResultPaneMode } from '../sqlResultWorkspace';
import { resolveEditorSplitRatio } from '../editorSplit';
import type { ResultEditCommit } from '../resultEditing';
import { transactionBadge, transactionTooltip, type SqlTransactionState } from '../sqlTransaction';
import type { SqlEditorOnMount, SqlEditorProps } from '../sqlEditorTypes';
import { useStableEvent } from '../hooks/useStableEvent';
import { HeaderDock, useHeaderDocked } from './HeaderDock';
import { isMacPlatform, SHORTCUT_HINTS, shortcutKeycap } from '../keyboardShortcuts';
import { hasAnyConnectionPermission, hasConnectionPermission } from '../accessControl';
import { ScriptExecutionLog } from './ScriptExecutionLog';
import { PanelLoading } from './PanelState';
import { commandOptionsLabel, effectiveCommandOptions, isCommandTab, supportsScriptTransaction, type CommandWindowOptions } from '../commandWindow';
import { needsScriptLog, resolveResultTabKey, SCRIPT_LOG_KEY, tabbedResults } from '../scriptExecutionLog';
import { customDelimiterProblem, DELIMITER_MODE_OPTIONS, type SqlDelimiterMode, type SqlDelimiterSetting } from '../scriptDelimiter';

const macPlatform = isMacPlatform();
// 命令窗口只在跑过一次命令之后才出现：懒加载，不进可输入工作台的静态依赖。
const CommandConsole = lazy(() => import('./CommandConsole').then((module) => ({ default: module.CommandConsole })));

const { Header } = Layout;
const { Text } = Typography;
const MIN_EDITOR_HEIGHT = 120;
const MIN_RESULTS_HEIGHT = 240;
const RESIZER_HEIGHT = 5;
export const SqlWorkspace = memo(function SqlWorkspace({ draftSaveState, selected, activeSchema, namespaceKind, schemaOptions, onSchemaChange, unavailableReason, sessionConnectionId, tabs, activeTabId, activeTab, status, loading, cancelling, cancellable, historyLoading, pagingResultKey, themeMode, editorSplitRatio, editorSplitRatioTouched, onEditorSplitRatioChange, onOpenInCommandTab, onSqlChange, onEditorMount, completionSource, onResolveUnknownObjects, onDefinitionProbe, onDefinitionActivate, onFormat, onExplain, onExecute, onCancel, onExport, onOpenHistory, onSqlFileSelect, onOpenSqlFileTasks, onOpenSnippets, onSaveSnippet, onResultTabChange, onResultPageChange, onPreviewResultEdits, onCommitResultEdits, transactionState, onBeginTransaction, onFinishTransaction, scriptTransactionMode, scriptEndAction, onScriptTransactionModeChange, onScriptEndActionChange, onDelimiterChange, onExecuteCommand, onCommandOptionsChange, onLocateCommandLines, onCloseCommand, onCommandFinished }: {
  draftSaveState?: string;
  selected: Connection | null;
  activeSchema?: string;
  namespaceKind?: 'SCHEMA' | 'CATALOG';
  /**
   * 这个查询标签可选的 Schema（或 MySQL 的数据库）。每个标签各自记着自己的那一个，
   * 和 DBeaver 一样 —— 以前所有标签都跟着资源管理器走，在一个标签里查 A 库、另一个标签里改 B 库，
   * 来回切标签就得来回改资源管理器。为空表示这种库没有可切的命名空间，不显示选择器。
   */
  schemaOptions?: string[];
  onSchemaChange?: (schema: string) => void;
  /** 这个标签绑定的连接不可用（被删、没权限）时的说明：执行与导出都禁用，提示里写清楚怎么办。 */
  unavailableReason?: string;
  sessionConnectionId: number | null;
  tabs: SqlTab[];
  activeTabId: string;
  activeTab: SqlTab;
  status: WorkspaceStatus;
  loading: boolean;
  cancelling: boolean;
  cancellable: boolean;
  historyLoading: boolean;
  pagingResultKey: string | null;
  themeMode: 'light' | 'dark';
  editorSplitRatio: number;
  editorSplitRatioTouched: boolean;
  onEditorSplitRatioChange: (value: number) => void;
  /** 新开一个独立的命令窗口标签。 */
  /** 把当前查询窗口里的脚本搬到一个新的命令窗口（当前标签不动）。 */
  onOpenInCommandTab: (sql: string) => void;
  onSqlChange: (connectionId: number | null, tabId: string, sql: string) => void;
  onEditorMount: SqlEditorOnMount;
  completionSource: SqlEditorProps['completionSource'];
  onResolveUnknownObjects: SqlEditorProps['onResolveUnknownObjects'];
  onDefinitionProbe: SqlEditorProps['onDefinitionProbe'];
  onDefinitionActivate: SqlEditorProps['onDefinitionActivate'];
  onFormat: (liveSql?: string) => void;
  onExplain: (liveSql?: string) => void;
  onExecute: (liveSql?: string) => void;
  onCancel: () => void;
  /** 重新查询并导出。exactSql 给定时导出的就是这条（结果区的「重新执行原 SQL 导出」），否则取编辑器的选中或全文。 */
  onExport: (format: ExportFormat, liveSql?: string, exactSql?: string) => void;
  onOpenHistory: () => void;
  onSqlFileSelect: (file: File) => void;
  onOpenSqlFileTasks: () => void;
  onOpenSnippets: () => void;
  onSaveSnippet: (sql: string) => void;
  onResultTabChange: (key: string) => void;
  onResultPageChange: (result: SqlStatementResult, navigation: SqlPageNavigation) => void;
  /** 生成将要执行的语句，提交前给用户确认。 */
  onPreviewResultEdits: (request: ResultEditCommit) => Promise<string[]>;
  onCommitResultEdits: (request: ResultEditCommit) => Promise<void>;
  transactionState: SqlTransactionState;
  scriptTransactionMode: 'AUTO' | 'SCRIPT';
  scriptEndAction: 'COMMIT' | 'ROLLBACK';
  onScriptTransactionModeChange: (mode: 'AUTO' | 'SCRIPT') => void;
  /** 当前标签页的语句分隔方式（分号 / 空行 / 自定义独占行符号），按标签页记。 */
  onDelimiterChange: (delimiter: SqlDelimiterSetting) => void;
  /** 命令窗口：把当前或选中的脚本交给后台逐条执行，结果是滚动日志。 */
  onExecuteCommand: (liveSql?: string) => void;
  onCommandOptionsChange: (options: CommandWindowOptions) => void;
  /** 日志里的行号（相对提交的那段文字）在编辑器里选中。 */
  onLocateCommandLines: (startLine: number, endLine: number) => void;
  onCloseCommand: () => void;
  onCommandFinished: (view: SqlCommandView) => void;
  onScriptEndActionChange: (action: 'COMMIT' | 'ROLLBACK') => void;
  onBeginTransaction: () => void;
  onFinishTransaction: (commit: boolean) => void;
}) {
  const canQuery = Boolean(selected && hasConnectionPermission(selected, 'QUERY'));
  const canWrite = Boolean(selected && hasConnectionPermission(selected, 'DATA_WRITE'));
  const canExecute = Boolean(selected && !unavailableReason && hasAnyConnectionPermission(selected, ['QUERY', 'DATA_WRITE', 'DDL']));
  const canExport = canQuery && Boolean(selected && hasConnectionPermission(selected, 'EXPORT'));
  const [draftSql, setDraftSql] = useState(activeTab.sql);
  const [resultPaneMode, setResultPaneMode] = useState<ResultPaneMode>('normal');
  const [executionMenuOpen, setExecutionMenuOpen] = useState(false);
  const [executionElapsedMs, setExecutionElapsedMs] = useState(0);
  const draftRef = useRef(activeTab.sql);
  const draftCommitTimerRef = useRef<number | null>(null);
  const previousResultsRef = useRef(activeTab.results);
  const sqlFileInputRef = useRef<HTMLInputElement>(null);
  const onSqlChangeRef = useRef(onSqlChange);
  const onResultPageChangeRef = useRef(onResultPageChange);
  const { elementRef: splitRef, height: splitHeight } = useVisibleElementHeight();

  useEffect(() => {
    if (!loading) {
      setExecutionElapsedMs(0);
      return;
    }
    const startedAt = performance.now();
    const updateElapsed = () => setExecutionElapsedMs(performance.now() - startedAt);
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 250);
    return () => window.clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    onSqlChangeRef.current = onSqlChange;
  }, [onSqlChange]);

  useEffect(() => {
    onResultPageChangeRef.current = onResultPageChange;
  }, [onResultPageChange]);

  const handleResultPageChange = useCallback((result: SqlStatementResult, navigation: SqlPageNavigation) => {
    onResultPageChangeRef.current(result, navigation);
  }, []);

  useEffect(() => {
    draftRef.current = activeTab.sql;
    setDraftSql(activeTab.sql);
  }, [activeTab.sql, activeTabId]);

  useEffect(() => {
    if (activeTab.results.length === 0) {
      setResultPaneMode('normal');
    } else if (previousResultsRef.current !== activeTab.results) {
      setResultPaneMode((current) => nextResultPaneMode(current, 'new-result'));
    }
    previousResultsRef.current = activeTab.results;
  }, [activeTab.results]);

  useEffect(() => () => {
    if (draftCommitTimerRef.current != null) window.clearTimeout(draftCommitTimerRef.current);
    onSqlChangeRef.current(sessionConnectionId, activeTabId, draftRef.current);
  }, [activeTabId, sessionConnectionId]);

  function updateDraft(value: string) {
    draftRef.current = value;
    setDraftSql(value);
    if (draftCommitTimerRef.current != null) window.clearTimeout(draftCommitTimerRef.current);
    draftCommitTimerRef.current = window.setTimeout(() => {
      draftCommitTimerRef.current = null;
      onSqlChangeRef.current(sessionConnectionId, activeTabId, draftRef.current);
    }, 300);
  }

  function commitDraft() {
    if (draftCommitTimerRef.current != null) {
      window.clearTimeout(draftCommitTimerRef.current);
      draftCommitTimerRef.current = null;
    }
    onSqlChangeRef.current(sessionConnectionId, activeTabId, draftRef.current);
  }

  // A plain function declaration gets a new identity every render, which
  // defeats SqlEditorSurface's memo() even when `value` itself has not
  // changed — e.g. the 250ms elapsed-time ticker below re-renders this
  // component 4x/sec while a query runs, and without a stable identity that
  // used to re-render the editor surface on every tick too.
  const editorChangeEvent = useStableEvent(updateDraft);
  const editorFormatEvent = useStableEvent(() => { commitDraft(); onFormat(draftRef.current); });
  // 命令窗口标签里，执行（含 Ctrl/Cmd+Enter、重试、空状态按钮）一律走后台逐条执行。
  const commandTab = isCommandTab(activeTab);
  function runActive() {
    commitDraft();
    if (commandTab) onExecuteCommand(draftRef.current);
    else onExecute(draftRef.current);
  }
  const editorExecuteEvent = useStableEvent(runActive);

  // 结果区「重新执行原 SQL 导出」：重新执行产生这份结果的那条 SQL，而不是编辑器里此刻的内容 ——
  // 脚本里有多条语句、或者跑完之后又改了编辑器时，两者不是一回事。
  const exportFullResult = useStableEvent((result: SqlStatementResult, format: ExportFormat) => {
    commitDraft();
    onExport(format, draftRef.current, result.sql);
  });

  // 多条语句时，DML/DDL 合进「执行日志」一个标签；只有查询结果与失败的那条单独成标签。
  const showScriptLog = needsScriptLog(activeTab.results);
  const tabResults = useMemo(() => showScriptLog ? tabbedResults(activeTab.results) : activeTab.results, [activeTab.results, showScriptLog]);
  const tabKeys = useMemo(() => [...(showScriptLog ? [SCRIPT_LOG_KEY] : []), ...tabResults.map((result) => statementResultKey(result))],
    [showScriptLog, tabResults]);
  const commandOptions = effectiveCommandOptions(activeTab.commandOptions, selected?.dbType);
  const activeResultKey = resolveResultTabKey(activeTab.activeResultKey || (activeTab.results[0] ? statementResultKey(activeTab.results[0]) : undefined), tabKeys);
  const activeResult = activeTab.results.find((result) => statementResultKey(result) === activeResultKey) || tabResults[0] || activeTab.results[0];
  const resultItems = useMemo(() => [...(showScriptLog ? [{
    key: SCRIPT_LOG_KEY,
    label: `执行日志 ${activeTab.results.length}`,
    children: <ScriptExecutionLog results={activeTab.results} notices={activeTab.scriptNotices} />
  }] : []), ...tabResults.map((result) => {
    const resultKey = statementResultKey(result);
    return {
      key: resultKey,
      label: sqlStatementResultLabel(result),
      children: (
        <StatementResultPanel
          result={result}
          selectedConnectionId={selected?.id}
          dbType={selected?.dbType}
          active={activeResultKey === resultKey}
          pagingLoading={pagingResultKey === `${activeTab.id}:${resultKey}`}
          paneMode={resultPaneMode}
          showIdentity={false}
          onPaneModeChange={setResultPaneMode}
          onPageChange={handleResultPageChange}
          connectionId={selected?.id}
          onPreviewEdits={canWrite ? onPreviewResultEdits : undefined}
          onCommitEdits={canWrite ? onCommitResultEdits : undefined}
          onExportFull={canExport ? exportFullResult : undefined}
        />
      )
    };
  })], [showScriptLog, tabResults, activeTab.scriptNotices, activeResultKey, activeTab.id, activeTab.results, canExport, canWrite, exportFullResult, handleResultPageChange, onCommitResultEdits, onPreviewResultEdits, pagingResultKey, resultPaneMode, selected?.dbType, selected?.id]);
  // 用户拖过分隔条就完全听用户的；没拖过时按「有没有结果 + SQL 有多少行」推算，
  // 而不是无论内容如何都给编辑器固定的一半。
  const preferredSplitRatio = resolveEditorSplitRatio({
    touched: editorSplitRatioTouched,
    storedRatio: editorSplitRatio,
    hasResults: activeTab.results.length > 0 || Boolean(activeTab.command),
    sql: draftSql,
    containerHeight: splitHeight
  });
  const splitLimits = editorSplitLimits(splitHeight, preferredSplitRatio);
  /*
    「更多」只放编辑之外、执行之外的东西。执行相关的（命令窗口、本地 SQL 文件、文件任务）
    归到执行按钮右侧的下拉里，标签相关的（重命名、复制、找回）归到标签栏 —— 以前命令窗口
    在工具栏、标签栏、「更多」里各有一个入口，找东西靠记忆而不是靠位置。
  */
  const moreMenu: MenuProps = {
    items: [
      { key: 'snippets', icon: <BookOutlined />, label: 'SQL 片段库' },
      { key: 'save-snippet', icon: <SaveOutlined />, label: '把当前 SQL 保存为片段', disabled: !draftSql.trim() },
      // 导出只在结果区有一个入口（当前批次 / 重新执行原 SQL 两组）；这里原来还有一份「重新查询并导出」。
      ...(commandTab ? [] : [{ type: 'divider' as const }, {
        key: 'explain',
        icon: <FundProjectionScreenOutlined />,
        label: '查看执行计划',
        disabled: !canQuery || loading || !selected?.capabilities?.explain
      }])
    ],
    onClick: ({ key }) => {
      if (key === 'snippets') {
        onOpenSnippets();
        return;
      }
      if (key === 'save-snippet') {
        commitDraft();
        onSaveSnippet(draftRef.current);
        return;
      }
      if (key === 'explain') {
        commitDraft();
        onExplain(draftRef.current);
        return;
      }
    }
  };

  const delimiterMode = activeTab.delimiter?.mode ?? 'AUTO';
  const delimiterOption = DELIMITER_MODE_OPTIONS.find((option) => option.value === delimiterMode);
  // 窗口级「脚本控制事务」只对 Oracle 系的查询窗口有意义；命令窗口在后台独立连接上跑，不受它影响。
  const windowTransactionAvailable = !commandTab && Boolean(selected && ['oracle', 'oceanbase-oracle'].includes(selected.dbType));
  /*
    这些设置收进了执行下拉，但不是默认值的时候必须在工具栏上看得见：分隔方式改了会让同一段
    脚本切成不同的语句，脚本控制事务会让执行完的写入停在未提交状态 —— 藏起来的非默认设置
    就是下一次「怎么跟我想的不一样」。
  */
  const executionNotices = [
    delimiterMode !== 'AUTO'
      ? `分隔：${delimiterOption?.short ?? delimiterMode}${delimiterMode === 'CUSTOM' && activeTab.delimiter?.token ? ` ${activeTab.delimiter.token}` : ''}`
      : null,
    windowTransactionAvailable && scriptTransactionMode === 'SCRIPT'
      ? `脚本控制事务 · ${scriptEndAction === 'COMMIT' ? '成功后提交' : '结束时回滚'}`
      : null
  ].filter((notice): notice is string => Boolean(notice));

  function runExecutionAction(action: () => void) {
    setExecutionMenuOpen(false);
    action();
  }

  const commandOptionsContent = (
    <div className="command-options">
      <Text type="secondary">遇到错误</Text>
      <Segmented size="small" value={commandOptions.onError} disabled={loading}
        options={[{ value: 'STOP', label: '停止' }, { value: 'CONTINUE', label: '继续执行' }]}
        onChange={(value) => onCommandOptionsChange({ ...commandOptions, onError: value as CommandWindowOptions['onError'] })} />
      <Text type="secondary">事务</Text>
      <Segmented size="small" value={commandOptions.transactionMode} disabled={loading}
        options={[
          { value: 'AUTOCOMMIT', label: '逐条提交' },
          { value: 'SCRIPT', label: '脚本控制', disabled: !supportsScriptTransaction(selected?.dbType) }
        ]}
        onChange={(value) => onCommandOptionsChange({ ...commandOptions, transactionMode: value as CommandWindowOptions['transactionMode'] })} />
      {commandOptions.transactionMode === 'SCRIPT' && <>
        <Text type="secondary">脚本结束时</Text>
        <Segmented size="small" value={commandOptions.endOfFileAction} disabled={loading}
          options={[{ value: 'ROLLBACK', label: '回滚剩余事务' }, { value: 'COMMIT', label: '提交剩余事务' }]}
          onChange={(value) => onCommandOptionsChange({ ...commandOptions, endOfFileAction: value as CommandWindowOptions['endOfFileAction'] })} />
      </>}
      <Text type="secondary" className="command-options-hint">
        {commandOptions.transactionMode === 'SCRIPT'
          ? '按脚本里的 COMMIT / ROLLBACK 走；失败的那条由数据库回滚，事务本身保留。'
          : '每条成功即生效，失败的那条不生效。'}
        脚本里的 WHENEVER SQLERROR CONTINUE / EXIT 会在执行到那一行时改变遇错策略。
      </Text>
    </div>
  );

  /*
    执行按钮右侧的下拉：其它执行方式 + 执行选项。原来这些散在工具栏的三个下拉、
    命令窗口按钮的气泡和「更多」菜单里，常驻工具栏的却是最少改动的那几项。
  */
  const executionMenuContent = (
    <div className="execution-menu">
      <div className="execution-menu-actions">
        {!commandTab && (
          <Button type="text" block icon={<CodeOutlined />} disabled={!canExecute || loading}
            onClick={() => runExecutionAction(() => { commitDraft(); onExecuteCommand(draftRef.current); })}>
            在命令窗口执行
          </Button>
        )}
        {!commandTab && (
          <Button type="text" block icon={<ExportOutlined />} disabled={!draftSql.trim()}
            onClick={() => runExecutionAction(() => { commitDraft(); onOpenInCommandTab(draftRef.current); })}>
            在新命令窗口中打开
          </Button>
        )}
        <Button type="text" block icon={<FileTextOutlined />} disabled={!canExecute}
          onClick={() => runExecutionAction(() => sqlFileInputRef.current?.click())}>
          执行本地 SQL 文件…
        </Button>
        <Button type="text" block icon={<ProfileOutlined />} disabled={!canExecute}
          onClick={() => runExecutionAction(onOpenSqlFileTasks)}>
          查看 SQL 文件任务
        </Button>
      </div>
      <Divider className="execution-menu-divider" />
      <div className="command-options">
        <Text type="secondary">语句分隔</Text>
        <Space size={4}>
          <Segmented size="small" value={delimiterMode} disabled={loading}
            options={DELIMITER_MODE_OPTIONS.map((option) => ({ value: option.value, label: option.short }))}
            onChange={(value) => {
              const mode = value as SqlDelimiterMode;
              onDelimiterChange(mode === 'CUSTOM' ? { mode, token: activeTab.delimiter?.token ?? '!' } : { mode });
            }} />
          {delimiterMode === 'CUSTOM' && (
            <Input size="small" aria-label="自定义分隔符" className="sql-delimiter-token" value={activeTab.delimiter?.token ?? ''}
              disabled={loading}
              status={customDelimiterProblem(activeTab.delimiter?.token ?? '') ? 'error' : undefined}
              title={customDelimiterProblem(activeTab.delimiter?.token ?? '') ?? '独占一行的这个符号就是语句边界'}
              onChange={(event) => onDelimiterChange({ mode: 'CUSTOM', token: event.target.value })} />
          )}
        </Space>
        <Text type="secondary" className="command-options-hint">{delimiterOption?.hint}</Text>
        {windowTransactionAvailable && <>
          <Text type="secondary">窗口事务</Text>
          <Segmented size="small" value={scriptTransactionMode}
            disabled={loading || Boolean(transactionState.transaction) || transactionState.pending}
            options={[{ value: 'AUTO', label: '普通执行' }, { value: 'SCRIPT', label: '脚本控制' }]}
            onChange={(value) => onScriptTransactionModeChange(value as 'AUTO' | 'SCRIPT')} />
          {scriptTransactionMode === 'SCRIPT' && <>
            <Text type="secondary">脚本结束时</Text>
            <Segmented size="small" value={scriptEndAction} disabled={loading}
              options={[{ value: 'ROLLBACK', label: '回滚剩余事务' }, { value: 'COMMIT', label: '成功后提交' }]}
              onChange={(value) => onScriptEndActionChange(value as 'COMMIT' | 'ROLLBACK')} />
          </>}
        </>}
      </div>
      <Divider className="execution-menu-divider" titlePlacement="start" plain>命令窗口</Divider>
      {commandOptionsContent}
    </div>
  );

  const namespaceLabel = namespaceKind === 'CATALOG' ? '数据库' : 'Schema';
  // 宽屏时按钮停靠到顶栏正中间、Schema 停到连接选择器旁边（见 HeaderDock），工作区自己那一行工具栏省掉，
  // 编辑器多出 44px。窄屏顶栏放不下，两样都留在工作区里。
  const docked = useHeaderDocked();
  // 命令窗口在后台的独立连接上按连接默认 Schema 执行，不认这个选择：显示出来就是一个不起作用的开关。
  const schemaSelect = selected && !commandTab && schemaOptions && schemaOptions.length > 0 && onSchemaChange && (
            // 说明放在原生 title 上而不是 Tooltip：气泡会盖住刚展开的下拉列表。
            <span className="sql-schema-select-wrap" title={transactionState.transaction
              ? `手动事务开着时${namespaceLabel}固定为事务开启时的那个，提交或回滚后才能切换。`
              : `这个查询标签在哪个${namespaceLabel}下执行。每个标签各自记着，切换标签或在资源管理器里换${namespaceLabel}都不会影响它。`}>
              <Select
                className="sql-schema-select"
                size="small"
                showSearch
                aria-label={`当前标签的${namespaceLabel}`}
                value={activeSchema}
                placeholder={`${namespaceLabel}：连接默认值`}
                // 事务绑定在开启时的 Schema 上，中途换了也不会生效，只会让界面和实际执行对不上。
                disabled={loading || Boolean(transactionState.transaction)}
                options={schemaOptions.map((schema) => ({ value: schema, label: schema }))}
                labelRender={({ label }) => <span className="sql-schema-select-label"><span className="sql-schema-select-kind">{namespaceLabel}</span>{label}</span>}
                onChange={onSchemaChange}
              />
            </span>
          );
  const toolbarActions = (
        <div className={`sql-toolbar-actions${docked ? ' is-docked' : ''}`}>
          {!docked && schemaSelect}
          <Space size={4} className="sql-toolbar-group">
            <Tooltip title={`格式化 SQL（${SHORTCUT_HINTS.formatSql}）`}>
              <Button className="sql-toolbar-button" size="small" icon={<FormatPainterOutlined />} aria-label="格式化当前 SQL 语句" disabled={loading} onClick={() => { commitDraft(); onFormat(draftRef.current); }}>
                <span className="sql-toolbar-label">格式化</span>
                <kbd className="sql-toolbar-keycap">{shortcutKeycap(SHORTCUT_HINTS.formatSql, macPlatform)}</kbd>
              </Button>
            </Tooltip>
            <Tooltip title="SQL 历史">
              <Button className="sql-toolbar-button" size="small" icon={<HistoryOutlined />} aria-label="查看 SQL 历史" disabled={!canQuery || historyLoading} loading={historyLoading} onClick={onOpenHistory}>
                <span className="sql-toolbar-label">历史</span>
              </Button>
            </Tooltip>
            <Dropdown trigger={['click']} menu={moreMenu}>
              <Button className="sql-toolbar-button" size="small" icon={<MoreOutlined />} aria-label="更多 SQL 操作">
                <span className="sql-toolbar-label">更多</span>
              </Button>
            </Dropdown>
          </Space>
          <Space size={4} className="sql-toolbar-group sql-toolbar-transaction-group">
            {executionNotices.length > 0 && (
              <Tooltip title="非默认的执行设置，可在执行按钮右侧的下拉里修改">
                <Tag className="sql-execution-notice" variant="filled" onClick={() => setExecutionMenuOpen(true)}>
                  {executionNotices.join(' · ')}
                </Tag>
              </Tooltip>
            )}
            {/* 命令窗口在后台的独立连接上执行，这个窗口的手动事务与它无关，不显示。
                只读连接或没有写权限时也不显示：一个永远点不了的按钮只是占地方。已经开着的事务照常显示，
                否则提交 / 回滚就没了入口。 */}
            {!commandTab && (transactionState.transaction || (canWrite && !selected?.readonly)) && <Tooltip title={transactionTooltip(transactionState)}>
              {transactionState.transaction ? (
                <Space.Compact>
                  <Button className="sql-toolbar-button" size="small" disabled>
                    <span className="sql-transaction-badge">{transactionBadge(transactionState)}</span>
                  </Button>
                  <Button
                    className="sql-toolbar-button"
                    size="small"
                    loading={transactionState.pending}
                    onClick={() => onFinishTransaction(false)}
                  >
                    回滚
                  </Button>
                  <Button
                    className="sql-toolbar-button"
                    size="small"
                    type="primary"
                    loading={transactionState.pending}
                    onClick={() => onFinishTransaction(true)}
                  >
                    提交
                  </Button>
                </Space.Compact>
              ) : (
                <Button
                  className="sql-toolbar-button"
                  size="small"
                  icon={<BranchesOutlined />}
                  disabled={loading || scriptTransactionMode === 'SCRIPT'}
                  loading={transactionState.pending}
                  onClick={onBeginTransaction}
                >
                  <span className="sql-toolbar-label">手动事务</span>
                </Button>
              )}
            </Tooltip>}
          </Space>
          <Space size={4} className="sql-toolbar-group sql-toolbar-execution-group">
            <Space.Compact>
              {commandTab ? (
                <Tooltip title={unavailableReason || `交给后台逐条执行选中内容或整段脚本（${SHORTCUT_HINTS.executeSql}），结果是一条滚动日志（${commandOptionsLabel(commandOptions)}）。执行期间可以继续编辑。`}>
                  <Button className="sql-toolbar-button sql-execute-button" size="small" type="primary" danger={selected?.environment === 'prod'} icon={<CodeOutlined />}
                    aria-label={selected?.environment === 'prod' ? '在生产环境执行命令窗口脚本' : '执行命令窗口脚本'} disabled={!canExecute || loading}
                    onClick={runActive}>
                    <span className="sql-toolbar-label">{selected?.environment === 'prod' ? '生产执行' : '执行'}</span>
                    <kbd className="sql-toolbar-keycap">{shortcutKeycap(SHORTCUT_HINTS.executeSql, macPlatform)}</kbd>
                  </Button>
                </Tooltip>
              ) : (
                <Tooltip title={loading && cancellable ? '请求数据库取消当前 SQL' : unavailableReason || `执行当前或选中 SQL（${SHORTCUT_HINTS.executeSql}）`}>
                  {loading && cancellable ? (
                    <Button className="sql-toolbar-button sql-execute-button" size="small" danger icon={<StopOutlined />} aria-label="取消执行 SQL" loading={cancelling} onClick={onCancel}>
                      <span className="sql-toolbar-label">{cancelling ? '正在取消' : `取消 ${formatElapsed(executionElapsedMs)}`}</span>
                    </Button>
                  ) : loading ? (
                    <Button className="sql-toolbar-button sql-execute-button" size="small" type="primary" aria-label="SQL 处理中" loading disabled>
                      <span className="sql-toolbar-label">处理中 {formatElapsed(executionElapsedMs)}</span>
                    </Button>
                  ) : (
                    <Button className="sql-toolbar-button sql-execute-button" size="small" type="primary" danger={selected?.environment === 'prod'} icon={<PlayCircleOutlined />} aria-label={selected?.environment === 'prod' ? '在生产环境执行当前或选中 SQL' : '执行当前或选中 SQL'} disabled={!canExecute} onClick={() => { commitDraft(); onExecute(draftRef.current); }}>
                      <span className="sql-toolbar-label">{selected?.environment === 'prod' ? '生产执行' : '执行'}</span>
                      <kbd className="sql-toolbar-keycap">{shortcutKeycap(SHORTCUT_HINTS.executeSql, macPlatform)}</kbd>
                    </Button>
                  )}
                </Tooltip>
              )}
              <Popover trigger="click" placement="bottomRight" open={executionMenuOpen} onOpenChange={setExecutionMenuOpen}
                title={commandTab ? '执行方式与命令窗口选项' : '其它执行方式与选项'} content={executionMenuContent}>
                <Button className="sql-toolbar-button" size="small" type={loading ? 'default' : 'primary'} danger={selected?.environment === 'prod'}
                  icon={<DownOutlined />} aria-label="更多执行方式与选项" disabled={!selected} />
              </Popover>
            </Space.Compact>
          </Space>
          <input
            ref={sqlFileInputRef}
            type="file"
            accept=".sql"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) onSqlFileSelect(file);
              event.currentTarget.value = '';
            }}
          />
        </div>
  );

  return (
    <div className={`workspace sql-workspace${docked ? ' is-toolbar-docked' : ''}`}>
      {docked ? <>
        <HeaderDock slot="toolbar">{toolbarActions}</HeaderDock>
        <HeaderDock slot="context">{schemaSelect}</HeaderDock>
      </> : (
        <Header className="workspace-toolbar">
          <Tooltip title={selected?.jdbcUrl} placement="bottomLeft">
            <div className="toolbar-title sql-workspace-title">
              <Text type="secondary" className="ellipsis-text">
                {selected ? selected.name : '请先选择数据库连接'}
                {/* 顶栏和资源管理器已各有一个「只读」标签，这里不再占一整条横幅，只补一句说明。 */}
                {selected?.readonly ? ' · 只读连接，写入和 DDL 会被拒绝' : ''}
              </Text>
            </div>
          </Tooltip>
          {toolbarActions}
        </Header>
      )}
      <div ref={splitRef} className="sql-split" id="sql-split-workspace">
        {resultPaneMode !== 'maximized' && <div className={`editor${resultPaneMode === 'collapsed' ? ' editor-with-collapsed-results' : ''}`} style={resultPaneMode === 'normal' ? { flexBasis: `${splitLimits.value * 100}%` } : undefined}>
          <SqlEditorSurface
            value={draftSql}
            themeMode={themeMode}
            executeDisabled={!canExecute || loading}
            onMount={onEditorMount}
            completionSource={completionSource}
            onResolveUnknownObjects={onResolveUnknownObjects}
            onDefinitionProbe={onDefinitionProbe}
            onDefinitionActivate={onDefinitionActivate}
            onChange={editorChangeEvent}
            onFormat={editorFormatEvent}
            onExecute={editorExecuteEvent}
          />
        </div>}
        {resultPaneMode === 'normal' && <PaneResizer
          direction="vertical"
          unit="ratio"
          commitOnRelease
          value={splitLimits.value}
          min={splitLimits.min}
          max={splitLimits.max}
          disabled={splitLimits.max - splitLimits.min < 0.01}
          ariaLabel="调整 SQL 编辑器和结果区高度"
          controlsId="sql-split-workspace"
          onChange={onEditorSplitRatioChange}
        />}
        <div className={`sql-results-pane is-${resultPaneMode}`}>
          {/* 上一次的结果还在时，失败必须以横幅形式压在结果上方：这是最常见的场景
              （跑一次、改一版、再跑一次失败），此前失败只写进底部状态栏，而结果区
              还显示着上一次的数据，看起来像执行成功了。 */}
          {activeTab.errorDetail && activeTab.results.length > 0 && resultPaneMode !== 'collapsed' && (
            <SqlExecutionErrorBanner
              detail={activeTab.errorDetail}
              retryDisabled={!canExecute || loading || !draftSql.trim()}
              onRetry={runActive}
            />
          )}
          {activeTab.command ? (
            <Suspense fallback={<PanelLoading compact text="正在打开命令窗口…" />}>
              <CommandConsole jobId={activeTab.command.jobId} onLocate={onLocateCommandLines} onClose={onCloseCommand} onFinished={onCommandFinished} />
            </Suspense>
          ) : resultPaneMode === 'collapsed' && activeResult ? (
            <CollapsedResultHeader result={activeResult} paneMode={resultPaneMode} onPaneModeChange={setResultPaneMode} />
          ) : activeTab.results.length === 1 ? (
            <div className="single-result-panel">
              <StatementResultPanel result={activeTab.results[0]} selectedConnectionId={selected?.id} dbType={selected?.dbType} active pagingLoading={pagingResultKey === `${activeTab.id}:${statementResultKey(activeTab.results[0])}`} paneMode={resultPaneMode} showIdentity onPaneModeChange={setResultPaneMode} onPageChange={handleResultPageChange} connectionId={selected?.id} onPreviewEdits={canWrite ? onPreviewResultEdits : undefined} onCommitEdits={canWrite ? onCommitResultEdits : undefined} onExportFull={canExport ? exportFullResult : undefined} />
            </div>
          ) : showScriptLog || resultItems.length > 1 ? (
            <Tabs className="result-tabs" activeKey={activeResultKey} onChange={onResultTabChange} items={resultItems} />
          ) : activeTab.errorDetail ? (
            <SqlExecutionErrorPanel
              detail={activeTab.errorDetail}
              retryDisabled={!canExecute || loading || !draftSql.trim()}
              onRetry={runActive}
            />
          ) : commandTab ? (
            <div className="sql-result-empty-state">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="命令窗口" />
              <Text type="secondary">
                在上方编写脚本，按 Ctrl/Cmd+Enter 交给后台逐条执行（有选中内容时只执行选中部分）。
                结果是一条滚动日志：每条语句的影响行数、查询的前几行、DBMS_OUTPUT 与报错行号；支持 PL/SQL 块、PROMPT 与 WHENEVER SQLERROR。
              </Text>
              <Text type="secondary">当前选项：{commandOptionsLabel(commandOptions)}（在执行按钮右侧的下拉里修改）</Text>
            </div>
          ) : (
            <div className="sql-result-empty-state">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚无执行结果" />
              {/* 执行、历史、片段库在上方工具栏都有，空状态里再摆一排同样的按钮只是噪音。 */}
              <Text type="secondary">选中 SQL 后按 Ctrl/Cmd+Enter，或直接执行光标所在语句。</Text>
            </div>
          )}
        </div>
      </div>
      <WorkspaceStatusBar status={status} trailing={<Text type="secondary">{loading ? `${cancelling ? '正在取消' : '执行中'} · ${formatElapsed(executionElapsedMs)} · ` : ''}{tabs.length} 个标签 · {draftSaveState}</Text>} />
    </div>
  );
});

/**
 * 整次执行失败时占据结果区。
 *
 * 之前失败只写进底部状态栏那条单行里：驱动原文动辄上百字符（还带着后端自动补的
 * LIMIT/OFFSET），在状态栏里会被截断，也没法选中复制，而结果区还停在「尚无执行结果」，
 * 看起来像什么都没发生。
 */
const SqlExecutionErrorPanel = memo(function SqlExecutionErrorPanel({ detail, retryDisabled, onRetry }: {
  detail: string;
  retryDisabled: boolean;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => setCopied(false), [detail]);

  return (
    <div className="sql-result-error-state" role="alert">
      <div className="sql-result-error-heading">
        <CloseCircleFilled className="sql-result-error-icon" />
        <Text strong>SQL 执行失败</Text>
        <Space size={4}>
          <Button
            size="small"
            icon={copied ? <CheckOutlined /> : <CopyOutlined />}
            onClick={() => {
              void navigator.clipboard?.writeText(detail).then(() => setCopied(true)).catch(() => undefined);
            }}
          >
            {copied ? '已复制' : '复制错误'}
          </Button>
          <Button size="small" type="primary" icon={<PlayCircleOutlined />} disabled={retryDisabled} onClick={onRetry}>重试</Button>
        </Space>
      </div>
      <pre className="sql-result-error-detail">{detail}</pre>
    </div>
  );
});

/** 失败发生时上一次的结果仍在屏幕上，用横幅明确「下面是上一次的结果」。 */
const SqlExecutionErrorBanner = memo(function SqlExecutionErrorBanner({ detail, retryDisabled, onRetry }: {
  detail: string;
  retryDisabled: boolean;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [detail]);

  return (
    <div className="sql-result-error-banner" role="alert">
      <div className="sql-result-error-banner-line">
        <CloseCircleFilled className="sql-result-error-icon" />
        <Text strong>本次执行失败</Text>
        <Text type="secondary" className="ellipsis-text">{detail}</Text>
        <Space size={4}>
          <Button size="small" type="text" onClick={() => setExpanded((current) => !current)}>
            {expanded ? '收起' : '展开'}
          </Button>
          <Button size="small" icon={<PlayCircleOutlined />} disabled={retryDisabled} onClick={onRetry}>重试</Button>
        </Space>
      </div>
      {expanded && <pre className="sql-result-error-detail">{detail}</pre>}
      <Text type="secondary" className="sql-result-error-stale">下方仍是上一次执行的结果。</Text>
    </div>
  );
});

const StatementResultPanel = memo(function StatementResultPanel({ result, selectedConnectionId, dbType, active, pagingLoading, paneMode, showIdentity, onPaneModeChange, onPageChange, connectionId, onPreviewEdits, onCommitEdits, onExportFull }: {
  result: SqlStatementResult;
  selectedConnectionId?: number;
  dbType?: string;
  active: boolean;
  pagingLoading: boolean;
  paneMode: ResultPaneMode;
  showIdentity: boolean;
  onPaneModeChange: (mode: ResultPaneMode) => void;
  onPageChange: (result: SqlStatementResult, navigation: SqlPageNavigation) => void;
  connectionId?: number;
  onPreviewEdits?: (request: ResultEditCommit) => Promise<string[]>;
  onCommitEdits?: (request: ResultEditCommit) => Promise<void>;
  /** 重新执行这条结果的 SQL 并由服务端导出；没有导出权限时不传。 */
  onExportFull?: (result: SqlStatementResult, format: ExportFormat) => void;
}) {
  const rowCount = result.result.resultSet ? result.result.rows.length : 0;
  const pagingEnabled = !result.result.page || selectedConnectionId === result.result.page.connectionId;
  const handlePageChange = useCallback((navigation: SqlPageNavigation) => {
    onPageChange(result, navigation);
  }, [onPageChange, result]);
  const handleExportFull = useMemo(() => onExportFull ? (format: ExportFormat) => onExportFull(result, format) : undefined, [onExportFull, result]);
  return (
    <div className="statement-result-panel">
      <div className="statement-result-meta">
        <div className="statement-result-summary">
          {showIdentity && <Text strong className="statement-result-title">{sqlStatementResultLabel(result)}</Text>}
          <Text type="secondary">
            {result.result.resultSet ? `${rowCount} 行` : `影响 ${result.result.affectedRows} 行`} · {result.result.elapsedMs}ms
            {result.result.truncated ? ' · 结果已截断' : ''}
          </Text>
        </div>
        <div className="statement-result-actions">
          {result.result.page && (
            <Tooltip title="翻页会重新执行原 SQL；未使用 ORDER BY 时结果顺序可能变化。">
              <Button type="text" size="small" icon={<InfoCircleOutlined />} aria-label="查看结果翻页说明" />
            </Tooltip>
          )}
          <StatementSqlButton result={result} />
          <ResultPaneModeButtons mode={paneMode} onChange={onPaneModeChange} />
        </div>
      </div>
      {result.status === 'FAILED' ? (
        <Alert type="error" showIcon title={`第 ${result.index} 条 SQL 执行失败`} description={result.errorMessage || '数据库返回未知错误'} />
      ) : (
        <div className="statement-result-content">
          <div className="statement-result-notices">
            {result.result.page && !pagingEnabled && <Alert type="warning" showIcon title="该结果来自其他连接，请切回原连接后再翻页。" />}
            {result.result.resultSet && (
              <ExplainInsightsPanel
                columns={result.result.columns.map((column) => column.label)}
                rows={result.result.rows}
              />
            )}
          </div>
          <ResultGrid result={result.result} fill active={active} pagingLoading={pagingLoading} pagingEnabled={pagingEnabled} dbType={dbType} sourceSql={result.sql} connectionId={connectionId} onPageChange={handlePageChange} onPreviewEdits={onPreviewEdits} onCommitEdits={onCommitEdits} onExportFull={handleExportFull} />
        </div>
      )}
    </div>
  );
});

function CollapsedResultHeader({ result, paneMode, onPaneModeChange }: {
  result: SqlStatementResult;
  paneMode: ResultPaneMode;
  onPaneModeChange: (mode: ResultPaneMode) => void;
}) {
  const rowCount = result.result.resultSet ? result.result.rows.length : result.result.affectedRows;
  return (
    <div className="collapsed-result-header">
      <div className="statement-result-summary">
        <Text strong className="statement-result-title">{sqlStatementResultLabel(result)}</Text>
        <Text type="secondary">{result.result.resultSet ? `${rowCount} 行` : `影响 ${rowCount} 行`} · {result.result.elapsedMs}ms</Text>
      </div>
      <div className="statement-result-actions">
        <StatementSqlButton result={result} />
        <ResultPaneModeButtons mode={paneMode} onChange={onPaneModeChange} />
      </div>
    </div>
  );
}

function StatementSqlButton({ result }: { result: SqlStatementResult }) {
  return (
    <Popover
      trigger="click"
      placement="topRight"
      title={`第 ${result.index} 条执行语句`}
      content={<pre className="statement-sql statement-sql-popover">{result.sql}</pre>}
    >
      <Button type="text" size="small" icon={<FileTextOutlined />} aria-label={`查看第 ${result.index} 条执行语句`} />
    </Popover>
  );
}

function ResultPaneModeButtons({ mode, onChange }: {
  mode: ResultPaneMode;
  onChange: (mode: ResultPaneMode) => void;
}) {
  return (
    <Space.Compact size="small" className="result-pane-mode-buttons">
      <Tooltip title={mode === 'collapsed' ? '展开结果区' : '收起结果区'}>
        <Button
          type="text"
          size="small"
          icon={mode === 'collapsed' ? <UpOutlined /> : <DownOutlined />}
          aria-label={mode === 'collapsed' ? '展开结果区' : '收起结果区'}
          onClick={() => onChange(nextResultPaneMode(mode, 'toggle-collapse'))}
        />
      </Tooltip>
      <Tooltip title={mode === 'maximized' ? '恢复分栏' : '最大化结果区'}>
        <Button
          type="text"
          size="small"
          icon={mode === 'maximized' ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
          aria-label={mode === 'maximized' ? '恢复编辑器与结果分栏' : '最大化结果区'}
          onClick={() => onChange(nextResultPaneMode(mode, 'toggle-maximize'))}
        />
      </Tooltip>
    </Space.Compact>
  );
}

function statementResultKey(result: SqlStatementResult) {
  return `statement-${result.index}`;
}

function formatElapsed(elapsedMs: number) {
  if (elapsedMs < 1_000) return `${Math.max(0, Math.round(elapsedMs))}ms`;
  if (elapsedMs < 60_000) return `${(elapsedMs / 1_000).toFixed(1)}s`;
  const minutes = Math.floor(elapsedMs / 60_000);
  const seconds = Math.floor((elapsedMs % 60_000) / 1_000);
  return `${minutes}m ${seconds}s`;
}

function editorSplitLimits(containerHeight: number | undefined, preferredValue: number) {
  if (!containerHeight || containerHeight <= 0) {
    return { min: 0.2, max: 0.8, value: Math.min(0.8, Math.max(0.2, preferredValue)) };
  }

  const min = Math.min(0.45, Math.max(0.2, MIN_EDITOR_HEIGHT / containerHeight));
  const heightLimitedMax = (containerHeight - RESIZER_HEIGHT - MIN_RESULTS_HEIGHT) / containerHeight;
  const max = Math.max(min, Math.min(0.8, heightLimitedMax));
  return { min, max, value: Math.min(max, Math.max(min, preferredValue)) };
}

function useVisibleElementHeight() {
  const elementRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    let animationFrame = 0;

    const measure = () => {
      animationFrame = 0;
      const bounds = element.getBoundingClientRect();
      if (element.getClientRects().length > 0 && bounds.height > 0) {
        setHeight((current) => current === bounds.height ? current : bounds.height);
      }
    };
    const scheduleMeasure = () => {
      if (animationFrame) cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(measure);
    };

    scheduleMeasure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleMeasure);
    observer?.observe(element);
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      if (animationFrame) cancelAnimationFrame(animationFrame);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, []);

  return { elementRef, height };
}
