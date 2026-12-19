package com.example.dbadmin.service.migration.mapping;

import com.alibaba.druid.DbType;
import com.alibaba.druid.sql.SQLUtils;
import com.alibaba.druid.sql.ast.SQLStatement;
import com.alibaba.druid.sql.ast.expr.SQLIdentifierExpr;
import com.alibaba.druid.sql.ast.expr.SQLPropertyExpr;
import com.alibaba.druid.sql.ast.statement.SQLCreateViewStatement;
import com.alibaba.druid.sql.ast.statement.SQLExprTableSource;
import com.alibaba.druid.sql.ast.statement.SQLTableElement;
import com.alibaba.druid.sql.visitor.SQLASTVisitorAdapter;
import com.example.dbadmin.dto.MigrationDtos.AssessmentFinding;
import com.example.dbadmin.service.SchemaExportScript;
import com.example.dbadmin.service.migration.model.CanonicalSchema.CanonicalProgramObject;
import com.example.dbadmin.service.migration.model.DbTargetDialect;
import com.example.dbadmin.service.migration.model.MigrationOptions;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 可编程对象（视图 / 物化视图 / 触发器 / 存储过程 / 函数）转换器。
 *
 * <p>三档策略：
 * <ol>
 *   <li>同家族（Oracle↔OB-Oracle↔DM、MySQL↔OB-MySQL↔MariaDB）：规则清洗 Schema 限定名、DEFINER 与物理存储子句；</li>
 *   <li>跨家族简单视图：基于 Druid AST + 常用函数规则（NVL/SYSDATE/FROM DUAL/引号）生成候选 SQL；</li>
 *   <li>跨家族复杂过程/函数/触发器：保留源码，等待用户提供目标 DDL。</li>
 * </ol></p>
 */
@Component
public class ProgramObjectTranslator {
    private static final Pattern ORACLE_EDITIONABLE = Pattern.compile("(?i)\\b(NON)?EDITIONABLE\\s+");
    private static final Pattern ORACLE_FROM_DUAL = Pattern.compile("(?i)\\s+FROM\\s+(?:SYS\\.)?DUAL\\b");
    private static final Pattern ORACLE_NVL = Pattern.compile("(?i)\\bNVL\\s*\\(");
    private static final Pattern ORACLE_SYSDATE = Pattern.compile("(?i)\\bSYSDATE\\b");
    private static final Pattern ORACLE_SYSTIMESTAMP = Pattern.compile("(?i)\\bSYSTIMESTAMP\\b");

    public record TranslationResult(
            String targetName,
            String translationMode,
            String targetSql,
            List<AssessmentFinding> findings
    ) {
    }

    public TranslationResult translateDeterministic(
            DbTargetDialect source,
            DbTargetDialect target,
            String sourceSchema,
            String targetSchema,
            CanonicalProgramObject object,
            MigrationOptions options
    ) {
        return translateDeterministic(source, target, sourceSchema, targetSchema, object, options, Map.of());
    }

    public TranslationResult translateDeterministic(
            DbTargetDialect source,
            DbTargetDialect target,
            String sourceSchema,
            String targetSchema,
            CanonicalProgramObject object,
            MigrationOptions options,
            Map<String, String> sourceToTargetTables
    ) {
        List<AssessmentFinding> findings = new ArrayList<>();
        String targetName = IdentifierMapper.map(object.name(), target, options.identifierCasePolicy()).targetName();
        String key = object.kind() + ":" + object.name();
        String override = options.programObjectOverrides().get(key);
        if (override != null && !override.isBlank()) {
            return new TranslationResult(targetName, "USER_EDITED", override.trim(), List.of());
        }

        // 检查目标库是否支持该对象类型
        if (!targetSupportsObjectKind(target, object.kind())) {
            findings.add(new AssessmentFinding("WARNING", "PROGRAM_OBJECT_UNSUPPORTED", object.kind(), object.name(), null,
                    "目标库 " + target.code() + " 不支持对象类型 " + object.kind() + "，默认跳过",
                    "请考虑改写为目标库等价机制（如物化视图改定时汇总表、触发器改应用层逻辑）"));
            return new TranslationResult(targetName, "UNSUPPORTED", "", findings);
        }

        String cleaned = SchemaExportScript.stripDefiner(object.sourceSql());
        if (source != null && source.sameFamily(target)) {
            String rewritten = rewriteSameFamily(cleaned, source, target, sourceSchema, targetSchema);
            return new TranslationResult(targetName, "SAME_FAMILY_AUTO", rewritten, findings);
        }

        if ("VIEW".equalsIgnoreCase(object.kind())) {
            String candidate = translateViewCrossFamily(
                    cleaned, source, target, sourceSchema, targetSchema, targetName, options, sourceToTargetTables, findings);
            return new TranslationResult(targetName, "RULE_ASSISTED", candidate, findings);
        }

        findings.add(new AssessmentFinding("WARNING", "PROGRAM_OBJECT_MANUAL_REVIEW", object.kind(), object.name(), null,
                "跨数据库家族的 " + object.kind() + "（" + object.name() + "）需要手工编写目标 DDL",
                "请根据源对象定义编写并核对目标 DDL，留空将跳过该对象"));
        return new TranslationResult(targetName, "MANUAL_REQUIRED", "", findings);
    }

    private String rewriteSameFamily(String sql, DbTargetDialect source, DbTargetDialect target, String sourceSchema, String targetSchema) {
        String out = sql.trim();
        if (source.isOracleFamily()) {
            out = ORACLE_EDITIONABLE.matcher(out).replaceAll("");
        }
        if (sourceSchema != null && !sourceSchema.isBlank() && targetSchema != null && !targetSchema.isBlank()
                && !sourceSchema.equalsIgnoreCase(targetSchema)) {
            out = out.replaceAll("(?i)\"" + Pattern.quote(sourceSchema) + "\"\\.", target.quoteIdentifier(targetSchema) + ".");
            out = out.replaceAll("(?i)`" + Pattern.quote(sourceSchema) + "`\\.", target.quoteIdentifier(targetSchema) + ".");
            out = out.replaceAll("(?i)\\b" + Pattern.quote(sourceSchema) + "\\.", target.quoteIdentifier(targetSchema) + ".");
        }
        return out;
    }

    private String translateViewCrossFamily(
            String sql,
            DbTargetDialect source,
            DbTargetDialect target,
            String sourceSchema,
            String targetSchema,
            String targetName,
            MigrationOptions options,
            Map<String, String> sourceToTargetTables,
            List<AssessmentFinding> findings
    ) {
        String rewritten = ORACLE_EDITIONABLE.matcher(sql.trim()).replaceAll("");
        if (source != null && source.isOracleFamily() && !target.isOracleFamily()) {
            rewritten = ORACLE_NVL.matcher(rewritten).replaceAll("COALESCE(");
            rewritten = ORACLE_SYSDATE.matcher(rewritten).replaceAll(
                    target == DbTargetDialect.SQLSERVER ? "GETDATE()" : "CURRENT_TIMESTAMP");
            rewritten = ORACLE_SYSTIMESTAMP.matcher(rewritten).replaceAll(
                    target == DbTargetDialect.SQLSERVER ? "SYSUTCDATETIME()" : "CURRENT_TIMESTAMP");
            if (target == DbTargetDialect.POSTGRESQL || target == DbTargetDialect.SQLSERVER || target == DbTargetDialect.SQLITE) {
                rewritten = ORACLE_FROM_DUAL.matcher(rewritten).replaceAll("");
            }
        }
        // 尝试用 Druid AST 解析、重写视图名与引用表名（按大小写策略与表名映射）并按目标方言重排
        boolean astRewritten = false;
        try {
            DbType srcDruid = toDruidDbType(source);
            DbType tgtDruid = toDruidDbType(target);
            if (srcDruid != null && tgtDruid != null) {
                SQLStatement stmt = SQLUtils.parseSingleStatement(rewritten, srcDruid);
                rewriteViewAstIdentifiers(stmt, target, sourceSchema, targetSchema, targetName, options, sourceToTargetTables);
                rewritten = SQLUtils.toSQLString(stmt, tgtDruid);
                astRewritten = true;
            }
        } catch (Exception ignored) {
            findings.add(new AssessmentFinding("WARNING", "VIEW_AST_FALLBACK", "VIEW", targetName, null,
                    "视图语法含方言特有写法，已退回正则规则改写，请手工核对目标 DDL", null));
        }
        if (!astRewritten && sourceToTargetTables != null && !sourceToTargetTables.isEmpty()) {
            for (var e : sourceToTargetTables.entrySet()) {
                rewritten = rewritten.replaceAll("(?i)\\b" + Pattern.quote(e.getKey()) + "\\b", Matcher.quoteReplacement(e.getValue()));
            }
        }
        if (sourceSchema != null && !sourceSchema.isBlank() && targetSchema != null && !targetSchema.isBlank()
                && !sourceSchema.equalsIgnoreCase(targetSchema)) {
            rewritten = rewritten.replaceAll("(?i)[\"`\\[]" + Pattern.quote(sourceSchema) + "[\"`\\]]\\.",
                    target.quoteIdentifier(targetSchema) + ".");
        }
        if (target.isMySqlFamily() && (source == null || !source.isMySqlFamily())) {
            rewritten = convertDoubleQuotedIdentifiersToBackticks(rewritten);
        } else if (!target.isMySqlFamily() && source != null && source.isMySqlFamily()) {
            rewritten = convertBackticksToTargetQuotes(rewritten, target);
        }
        rewritten = stripTrailingSemicolon(rewritten);
        findings.add(new AssessmentFinding("WARNING", "VIEW_NEEDS_REVIEW", "VIEW", targetName, null,
                "跨库视图已由规则生成候选语句，建议在目标库试运行核对函数与列名大小写", null));
        return rewritten;
    }

    private static void rewriteViewAstIdentifiers(
            SQLStatement stmt,
            DbTargetDialect target,
            String sourceSchema,
            String targetSchema,
            String targetViewName,
            MigrationOptions options,
            Map<String, String> sourceToTargetTables
    ) {
        String casePolicy = options == null ? "PRESERVE" : options.identifierCasePolicy();
        if (stmt instanceof SQLCreateViewStatement viewStmt) {
            if (targetSchema != null && !targetSchema.isBlank() && target != DbTargetDialect.SQLITE) {
                viewStmt.setName(new SQLPropertyExpr(new SQLIdentifierExpr(targetSchema), targetViewName));
            } else {
                viewStmt.setName(new SQLIdentifierExpr(targetViewName));
            }
            if (viewStmt.getColumns() != null) {
                for (SQLTableElement el : viewStmt.getColumns()) {
                    if (el instanceof SQLCreateViewStatement.Column col && col.getExpr() instanceof SQLIdentifierExpr id) {
                        String mappedCol = IdentifierMapper.map(stripQuotes(id.getName()), target, casePolicy).targetName();
                        id.setName(mappedCol);
                    }
                }
            }
        }
        stmt.accept(new SQLASTVisitorAdapter() {
            @Override
            public boolean visit(SQLExprTableSource x) {
                String rawTable = stripQuotes(x.getTableName());
                if (rawTable != null && !rawTable.isBlank()) {
                    String mapped = sourceToTargetTables == null ? null : sourceToTargetTables.get(rawTable.toLowerCase(Locale.ROOT));
                    String finalTable = mapped != null ? mapped : IdentifierMapper.map(rawTable, target, casePolicy).targetName();
                    String rawOwner = stripQuotes(x.getSchema());
                    if (rawOwner != null && !rawOwner.isBlank()) {
                        String finalOwner = (sourceSchema != null && rawOwner.equalsIgnoreCase(sourceSchema)
                                && targetSchema != null && !targetSchema.isBlank())
                                ? targetSchema : rawOwner;
                        if (target == DbTargetDialect.SQLITE) {
                            x.setExpr(new SQLIdentifierExpr(finalTable));
                        } else {
                            x.setExpr(new SQLPropertyExpr(new SQLIdentifierExpr(finalOwner), finalTable));
                        }
                    } else if (mapped != null && targetSchema != null && !targetSchema.isBlank() && target != DbTargetDialect.SQLITE) {
                        x.setExpr(new SQLPropertyExpr(new SQLIdentifierExpr(targetSchema), finalTable));
                    } else {
                        x.setSimpleName(finalTable);
                    }
                }
                return true;
            }
        });
    }

    private static String stripQuotes(String ident) {
        if (ident == null) return null;
        String s = ident.trim();
        if (s.length() >= 2 && ((s.startsWith("\"") && s.endsWith("\""))
                || (s.startsWith("`") && s.endsWith("`"))
                || (s.startsWith("[") && s.endsWith("]")))) {
            return s.substring(1, s.length() - 1);
        }
        return s;
    }

    /** 将双引号标识符转为 MySQL 反引号（跳过单引号字符串字面量，避免误伤字符串内容）。 */
    private static String convertDoubleQuotedIdentifiersToBackticks(String sql) {
        StringBuilder out = new StringBuilder(sql.length());
        boolean inSingle = false;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            if (c == '\'') {
                inSingle = !inSingle;
                out.append(c);
            } else if (!inSingle && c == '"') {
                out.append('`');
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    private static String convertBackticksToTargetQuotes(String sql, DbTargetDialect target) {
        StringBuilder out = new StringBuilder(sql.length());
        boolean inSingle = false;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            if (c == '\'') {
                inSingle = !inSingle;
                out.append(c);
            } else if (!inSingle && c == '`') {
                int end = sql.indexOf('`', i + 1);
                if (end > i) {
                    out.append(target.quoteIdentifier(sql.substring(i + 1, end)));
                    i = end;
                } else {
                    out.append(c);
                }
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    private static String stripTrailingSemicolon(String sql) {
        String trimmed = sql == null ? "" : sql.trim();
        return trimmed.endsWith(";") ? trimmed.substring(0, trimmed.length() - 1).trim() : trimmed;
    }

    private static boolean targetSupportsObjectKind(DbTargetDialect target, String kind) {
        String k = kind == null ? "" : kind.toUpperCase(Locale.ROOT);
        return switch (k) {
            case "VIEW" -> true;
            case "MATERIALIZED_VIEW" -> target.isOracleFamily() || target == DbTargetDialect.POSTGRESQL || target == DbTargetDialect.CLICKHOUSE;
            case "TRIGGER" -> target != DbTargetDialect.CLICKHOUSE;
            case "PROCEDURE" -> target != DbTargetDialect.SQLITE && target != DbTargetDialect.CLICKHOUSE && target != DbTargetDialect.H2;
            case "FUNCTION" -> target != DbTargetDialect.SQLITE;
            default -> target.isOracleFamily();
        };
    }

    private static DbType toDruidDbType(DbTargetDialect dialect) {
        if (dialect == null) return null;
        return switch (dialect) {
            case ORACLE -> DbType.oracle;
            case OCEANBASE_ORACLE -> DbType.oceanbase_oracle;
            case DAMENG -> DbType.dm;
            case MYSQL, OCEANBASE_MYSQL -> DbType.mysql;
            case MARIADB -> DbType.mariadb;
            case POSTGRESQL -> DbType.postgresql;
            case SQLSERVER -> DbType.sqlserver;
            case SQLITE -> DbType.sqlite;
            case H2 -> DbType.h2;
            case CLICKHOUSE -> DbType.clickhouse;
        };
    }
}
