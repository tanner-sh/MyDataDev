package com.example.dbadmin.mcp;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.slf4j.LoggerFactory;
import com.example.dbadmin.api.ApiProblemException;
import com.example.dbadmin.audit.AuditRequestContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.sql.SQLException;
import java.sql.SQLTimeoutException;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class McpToolErrorsTest {
    @AfterEach
    void clearRequestContext() { AuditRequestContext.clear(); }

    @Test
    void logsCallerSqlOnlyAtDebugAndKeepsDiagnosticsForOperationalFailures() {
        Logger logger = (Logger) LoggerFactory.getLogger(McpToolErrors.class);
        Level previous = logger.getLevel();
        var events = new ListAppender<ILoggingEvent>();
        events.start();
        logger.addAppender(events);
        try {
            logger.setLevel(Level.INFO);
            AuditRequestContext.set(new AuditRequestContext(null, null, null, "probe-log"));
            var invalid = new SQLException("ORA-00904: BEGIN_DATE", "42000", 904);
            var query = McpToolErrors.translate(invalid, McpToolErrors.Channel.QUERY, 30);
            assertThat(query).hasMessageContaining("ORA-00904").hasMessageContaining("[requestId=probe-log]");
            McpToolErrors.translate(new SQLException("duplicate", "23000"), McpToolErrors.Channel.EXECUTE, 60);
            McpToolErrors.translate(new SQLException("cancel", "HY008"), McpToolErrors.Channel.QUERY, 30);
            assertThat(events.list).isEmpty();

            McpToolErrors.translate(new SQLTimeoutException("driver detail"), McpToolErrors.Channel.QUERY, 30);
            assertThat(events.list).singleElement().satisfies(event -> {
                assertThat(event.getLevel()).isEqualTo(Level.WARN);
                assertThat(event.getFormattedMessage()).contains("probe-log", "SQL_TIMEOUT", "timeoutSeconds=30")
                        .doesNotContain("driver detail");
                assertThat(event.getThrowableProxy()).isNull();
            });

            events.list.clear();
            McpToolErrors.translate(invalid, McpToolErrors.Channel.OTHER, 0);
            McpToolErrors.translate(new SQLException("closed", "08003"), McpToolErrors.Channel.QUERY, 30);
            McpToolErrors.translate(new RuntimeException("unexpected"), McpToolErrors.Channel.QUERY, 30);
            logger.setLevel(Level.DEBUG);
            McpToolErrors.translate(invalid, McpToolErrors.Channel.QUERY, 30);
            assertThat(events.list).extracting(ILoggingEvent::getLevel)
                    .containsExactly(Level.WARN, Level.WARN, Level.ERROR, Level.DEBUG);
            assertThat(events.list).allSatisfy(event -> assertThat(event.getThrowableProxy()).isNotNull());
        } finally {
            logger.setLevel(previous);
            logger.detachAppender(events);
            events.stop();
        }
    }

    @Test
    void keepsTheProblemCodeAndTellsTheAgentWhatToSend() {
        var production = McpToolErrors.translate(new ApiProblemException(HttpStatus.CONFLICT, "PRODUCTION_CONFIRMATION_REQUIRED",
                "生产连接上的写操作需要输入连接名确认。", Map.of("confirmationText", "orders-prod")), McpToolErrors.Channel.EXECUTE, 60);
        assertThat(production.code()).isEqualTo("PRODUCTION_CONFIRMATION_REQUIRED");
        assertThat(production).hasMessageStartingWith("[PRODUCTION_CONFIRMATION_REQUIRED] ").hasMessageContaining("「orders-prod」");

        var unscoped = McpToolErrors.translate(new ApiProblemException(HttpStatus.CONFLICT, "UNSCOPED_MUTATION_CONFIRMATION_REQUIRED",
                "检测到未包含顶层 WHERE 条件的 UPDATE/DELETE。"), McpToolErrors.Channel.EXECUTE, 60);
        assertThat(unscoped).hasMessageContaining("unscopedMutationConfirmed=true");
    }

    @Test
    void reportsTimeoutsSeparatelyWithChannelSpecificAdvice() {
        var query = McpToolErrors.translate(new RuntimeException(new SQLTimeoutException("statement timeout")), McpToolErrors.Channel.QUERY, 30);
        assertThat(query.code()).isEqualTo(McpToolErrors.SQL_TIMEOUT);
        assertThat(query).hasMessageContaining("配置的语句超时为 30 秒").hasMessageContaining("查询超时")
                .hasMessageContaining("不确认数据库语句已终止").hasMessageNotContaining("已请求数据库取消")
                .hasMessageNotContaining("执行超过");

        var write = McpToolErrors.translate(new SQLException("ORA-01013: user requested cancel of current operation", "72000", 1013),
                McpToolErrors.Channel.EXECUTE, 60);
        assertThat(write.code()).isEqualTo(McpToolErrors.SQL_TIMEOUT);
        assertThat(write).hasMessageContaining("db_execute_script").hasMessageContaining("不能证明已回滚");

        assertThat(McpToolErrors.isTimeout(new SQLException("canceling statement due to statement timeout", "57014"))).isTrue();
        assertThat(McpToolErrors.isTimeout(new SQLException("ORA-00942: table or view does not exist", "42000", 942))).isFalse();
        assertThat(McpToolErrors.isTimeout(new SQLException("ORA-00600: internal error code, arguments: -4012, Timeout", "HY000", 600))).isTrue();
    }

    @Test
    void poolExhaustionIsAConnectionProblemNotAStatementTimeout() {
        var pool = McpToolErrors.translate(new java.sql.SQLTransientConnectionException(
                "remote-33 - Connection is not available, request timed out after 10000ms."), McpToolErrors.Channel.EXECUTE, 60);
        assertThat(pool.code()).isEqualTo("CONNECTION_UNAVAILABLE");
        assertThat(pool).hasMessageContaining("可能根本没有发出").hasMessageNotContaining("已请求数据库取消");
        assertThat(McpToolErrors.translate(new SQLException("Connection is closed", "08003"), McpToolErrors.Channel.QUERY, 30).code())
                .isEqualTo("CONNECTION_UNAVAILABLE");
    }

    @Test
    void sqlErrorsCarryStateAndVendorCodeAndCancellationIsNotATimeout() {
        var sql = McpToolErrors.translate(new IllegalStateException("脚本收尾失败",
                new SQLException("ORA-00942: table or view does not exist", "42000", 942)), McpToolErrors.Channel.OTHER, 0);
        assertThat(sql.code()).isEqualTo("SQL_ERROR");
        assertThat(sql).hasMessageContaining("SQLState=42000").hasMessageContaining("942").hasMessageContaining("ORA-00942");

        var cancelled = McpToolErrors.translate(new SQLException("MCP 请求已取消", "HY008"), McpToolErrors.Channel.QUERY, 30);
        assertThat(cancelled.code()).isEqualTo("CANCELLED");
        assertThat(cancelled).hasMessageContaining("不确认数据库语句已终止");

        assertThat(McpToolErrors.translate(new IllegalArgumentException("query 不能为空"), McpToolErrors.Channel.OTHER, 0))
                .hasMessage("[INVALID_REQUEST] query 不能为空");
    }

    @Test
    void includesTheHttpRequestIdWithoutLosingTheErrorCodeOrRootException() {
        AuditRequestContext.set(new AuditRequestContext(null, null, null, "probe-readback-1"));
        var original = new SQLException("Connection is closed", "08003");
        var translated = McpToolErrors.translate(original, McpToolErrors.Channel.QUERY, 30);

        assertThat(translated).hasMessageStartingWith("[CONNECTION_UNAVAILABLE]")
                .hasMessageContaining("[requestId=probe-readback-1]");
        assertThat(translated.getSuppressed()).containsExactly(original);
        assertThat(translated.getCause()).isNull();
    }

    @Test
    void neverAttachesACauseBecauseTheSdkReportsTheRootCauseMessage() {
        var original = new IllegalArgumentException("坏参数", new SQLException("底层原文"));
        var translated = McpToolErrors.translate(original, McpToolErrors.Channel.OTHER, 0);
        assertThat(translated.getCause()).isNull();
        assertThat(translated.getSuppressed()).containsExactly(original);
        assertThat(McpToolErrors.translate(translated, McpToolErrors.Channel.OTHER, 0)).isSameAs(translated);
    }
}
