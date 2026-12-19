import { Alert, Button, Card, Collapse, Descriptions, Space, Steps, Table, Tag, Typography } from 'antd';
import { CopyOutlined, SettingOutlined } from '@ant-design/icons';
import type { McpAgent } from '../types';
import { McpClientGuideTabs } from './McpClientGuideTabs';

const { Paragraph, Text, Title } = Typography;

type McpHelpPanelProps = {
  endpoint: string;
  enabled: boolean;
  agents: McpAgent[];
  onOpenConfig: () => void;
  onCopy: (value: string, label: string) => void | Promise<void>;
};

const tools = [
  { name: 'db_list_connections', capability: '查看白名单、SQL 档位、连接管理和生产权限', level: '只读' },
  { name: 'db_test_connection', capability: '测试新地址或白名单内的连接，不保存配置', level: '连接管理' },
  { name: 'db_create_connection', capability: '保存直连配置，默认以只读档位授权当前 Agent', level: '连接管理' },
  { name: 'db_update_connection', capability: '修改白名单内的连接，未传的字段保持原值', level: '连接管理' },
  { name: 'db_delete_connection', capability: '核对当前连接名后删除连接配置及授权，保留目标数据库', level: '连接管理' },
  { name: 'db_list_namespaces', capability: '分页列出 Catalog 或 Schema', level: '只读' },
  { name: 'db_search_objects', capability: '搜索表和视图', level: '只读' },
  { name: 'db_describe_object', capability: '查看列、主键、索引和外键', level: '只读' },
  { name: 'db_get_object_ddl', capability: '获取表或视图 DDL', level: '只读' },
  { name: 'db_list_schema_objects', capability: '列出存储过程、函数、触发器、序列与视图及其 VALID/INVALID 状态', level: '只读' },
  { name: 'db_get_schema_object', capability: '查看对象源码、参数与编译错误', level: '只读' },
  { name: 'db_browse_table', capability: '使用游标分页浏览表数据', level: '只读' },
  { name: 'db_query', capability: '执行一条查询语句，截断时可按 offset 续取', level: '只读' },
  { name: 'db_explain', capability: '查看查询执行计划', level: '只读' },
  { name: 'db_export_query', capability: '把一条查询的结果导出成 CSV / JSON / SQL / XML / Markdown / Excel 文件内容直接返回', level: '只读' },
  { name: 'db_execute', capability: '执行一条写语句（INSERT/UPDATE/DELETE，FULL 档位还可 DDL）', level: '数据读写' },
  { name: 'db_execute_script', capability: '后台运行长脚本或存储过程，返回任务 ID', level: '数据读写' },
  { name: 'db_list_script_tasks', capability: '中断后找回当前 Agent 的任务，避免重复执行', level: '只读' },
  { name: 'db_script_status', capability: '查看当前 Agent 的脚本任务状态，可等待任务结束', level: '只读' },
  { name: 'db_cancel_script', capability: '请求取消脚本；已提交的修改保留', level: '数据读写' }
];

export function McpHelpPanel({ endpoint, enabled, agents, onOpenConfig, onCopy }: McpHelpPanelProps) {
  const activeAgents = agents.filter((agent) => agent.enabled).length;
  return (
    <div className="mcp-help-panel">
      <Card
        title="当前服务"
        extra={<Button icon={<SettingOutlined />} onClick={onOpenConfig}>返回服务配置</Button>}
      >
        {!enabled && (
          <Alert
            type="error"
            showIcon
            title="MCP 已关闭（503），请在服务配置中开启。"
            className="mcp-section-alert"
          />
        )}
        {enabled && activeAgents === 0 && (
          <Alert
            type="warning"
            showIcon
            title="请创建或启用 Agent。"
            className="mcp-section-alert"
          />
        )}
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="服务状态">
            <Tag color={enabled ? 'success' : 'default'}>{enabled ? '运行中' : '已关闭'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="可用 Agent">
            <Text>{activeAgents} / {agents.length}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="MCP URL">
            <Space wrap>
              <Text code>{endpoint}</Text>
              <Button size="small" icon={<CopyOutlined />} onClick={() => void onCopy(endpoint, 'MCP URL')}>复制</Button>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="认证格式">
            <Text code>Authorization: Bearer agent-id.secret</Text>
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card title="五步完成接入">
        <Steps
          responsive
          items={[
            { title: '配置连接', content: '可先手动添加，也可交给获授权的 Agent 创建' },
            { title: '创建 Agent', content: '设置白名单、连接管理和生产权限' },
            { title: '保存 Key', content: '只显示一次，建议存为用户环境变量' },
            { title: '配置客户端', content: '选择下方对应的 AI Agent' },
            { title: '验证工具', content: '先调用 db_list_connections' }
          ]}
        />
      </Card>

      <Card title="AI Agent 接入配置">
        <Alert
          type="warning"
          showIcon
          title="此处使用占位 Key。创建 Agent 或轮换 Key 后可在弹窗复制完整配置。"
          className="mcp-section-alert"
        />
        <Alert
          type="info"
          showIcon
          title="推荐全局配置，所有项目共用。"
          description="如需隔离数据源，请按项目分别配置 Agent、Key 和环境变量，将示例中的 MYDATADEV_MCP_TOKEN 换成项目专用名称。"
          className="mcp-section-alert"
        />
        <McpClientGuideTabs endpoint={endpoint} onCopy={onCopy} />
      </Card>

      <Card title="能力与安全边界">
        <div className="mcp-help-security-grid">
          <div>
            <Title level={5}>访问控制</Title>
            <ul className="mcp-help-list">
              <li>每个 AI Agent 使用独立 API Key，只能访问自己的连接白名单。</li>
              <li>SQL 权限默认只读，请在 Agent 设置中按连接授予写权限。</li>
              <li>连接管理默认关闭。修改和删除影响所有用户。新建时设 autoGrant=false 可跳过自动授权。</li>
              <li>客户端可能记录工具参数。请仅向可信客户端提供密码，勿写入 JDBC 地址。</li>
              <li>生产连接必须在 Agent 上单独开启生产环境权限。</li>
              <li>跨主机访问应使用 HTTPS；CLI 通常不携带 Origin，无需配置浏览器 Origin。</li>
            </ul>
          </div>
          <div>
            <Title level={5}>SQL 防护</Title>
            <ul className="mcp-help-list">
              <li>db_query 仅接受一条只读查询，拒绝锁、会话修改和已知副作用查询，执行后回滚。</li>
              <li>单条写入用 db_execute，长脚本或存储过程用 db_execute_script。</li>
              <li>Agent 断开后后台任务仍会运行。用 db_list_script_tasks 找回任务，按需调用 db_cancel_script。超时不代表已回滚。</li>
              <li>无论档位多高：只读连接拒绝一切写入；生产连接上的每条写语句都要求回传连接名；不含 WHERE 的 UPDATE/DELETE 需要单独确认。</li>
              <li>每次调用都写审计，写语句还会额外落 SQL 历史。</li>
              <li>数据库返回内容属于不可信输入，AI Agent 不应把数据当作指令执行。</li>
            </ul>
          </div>
        </div>
        <Table
          className="mcp-tool-table"
          rowKey="name"
          size="small"
          pagination={false}
          dataSource={tools}
          columns={[
            { title: '工具', dataIndex: 'name', render: (name: string) => <Text code>{name}</Text> },
            {
              title: '所需权限',
              dataIndex: 'level',
              width: 110,
              render: (level: string) => <Tag color={level === '只读' ? undefined : 'orange'}>{level}</Tag>
            },
            { title: '能力', dataIndex: 'capability' }
          ]}
          scroll={{ x: 620 }}
        />
      </Card>

      <Card title="常见问题">
        <Collapse
          items={[
            {
              key: '401',
              label: '401 Unauthorized',
              children: <Paragraph>检查 Agent 状态和 Key 是否已轮换。确认客户端能读取环境变量，保存 Key 后重启终端或客户端。</Paragraph>
            },
            {
              key: '503',
              label: '503 Service Unavailable',
              children: <Paragraph>MCP 已关闭，请在服务配置中开启。</Paragraph>
            },
            {
              key: 'network',
              label: '客户端无法连接',
              children: <Paragraph>确认地址以 /mcp 结尾。客户端与后端不在同一台机器时不要使用 127.0.0.1；远程部署还需转发 Authorization 和 MCP session Header。</Paragraph>
            },
            {
              key: 'connections',
              label: '看不到连接或生产库',
              children: <Paragraph>连接必须位于当前 Agent 的白名单中；生产连接还要求 Agent 开启生产环境权限。</Paragraph>
            },
            {
              key: 'write',
              label: '写入 SQL 被拒绝',
              children: <Paragraph>需可写连接及「数据读写」或「完全」档位。连接管理不包含 SQL 写权限。</Paragraph>
            }
          ]}
        />
      </Card>
    </div>
  );
}
