package db.migration;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/** 清理 V14–V17 引入的内置助手数据，保留历史审计记录和独立的 MCP 配置。 */
public class V34__RemoveAiAssistant extends BaseJavaMigration {
    @Override
    public void migrate(Context context) throws Exception {
        try (var statement = context.getConnection().createStatement()) {
            statement.execute("DROP TABLE IF EXISTS ai_usage_daily");
            statement.execute("DROP TABLE IF EXISTS ai_glossary_gap");
            statement.execute("DROP TABLE IF EXISTS ai_business_glossary");
            statement.execute("DROP TABLE IF EXISTS ai_connection_policy");
            statement.execute("DROP TABLE IF EXISTS ai_settings");
        }
    }
}
