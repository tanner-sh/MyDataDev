package db.migration;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/** 连接管理单独授权，升级后即使原来授予了 FULL 也不能管理连接。 */
public class V33__McpConnectionManagement extends BaseJavaMigration {
    @Override
    public void migrate(Context context) throws Exception {
        try (var statement = context.getConnection().createStatement()) {
            statement.execute("ALTER TABLE mcp_agent ADD COLUMN IF NOT EXISTS allow_connection_management BOOLEAN NOT NULL DEFAULT FALSE");
        }
    }
}
