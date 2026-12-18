package com.example.dbadmin.mcp;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class McpApiKeyAuthenticationFilterTest {
    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void asyncCompletionReusesAuthenticationEvenAfterTheSessionHasDisappeared() throws Exception {
        var filter = filter();
        var request = authorizedRequest("agent-a.secret-a");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        SecurityContextHolder.clearContext();
        request.setDispatcherType(jakarta.servlet.DispatcherType.ASYNC);
        request.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "expired-session");
        response.setCommitted(true);
        var chain = new MockFilterChain();
        filter.doFilter(request, response, chain);
        assertThat(chain.getRequest()).isSameAs(request);
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isInstanceOf(McpAgentPrincipal.class);
        // A NEW request cannot reuse a missing/expired session.
        var fresh = authorizedRequest("agent-a.secret-a");
        fresh.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "expired-session");
        var rejected = new MockHttpServletResponse();
        filter.doFilter(fresh, rejected, new MockFilterChain());
        assertThat(rejected.getStatus()).isEqualTo(404);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"GET", "POST", "DELETE"})
    void missingSessionTellsAuthenticatedClientsToInitializeAgain(String method) throws Exception {
        var request = authorizedRequest("agent-a.secret-a");
        request.setMethod(method);
        request.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "missing-session");
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();

        filter().doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(404);
        assertThat(chain.getRequest()).isNull();
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
    }

    @Test
    void idleSessionExpiresWithNotFoundWhileInvalidCredentialsStillReturnUnauthorized() throws Exception {
        var clock = mock(Clock.class);
        when(clock.instant()).thenReturn(Instant.EPOCH);
        var filter = filter(clock);
        filter.doFilter(authorizedRequest("agent-a.secret-a"), new MockHttpServletResponse(), (request, response) ->
                ((MockHttpServletResponse) response).setHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "idle-session"));
        SecurityContextHolder.clearContext();

        when(clock.instant()).thenReturn(Instant.EPOCH.plus(31, ChronoUnit.MINUTES));
        var expired = authorizedRequest("agent-a.secret-a");
        expired.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "idle-session");
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();
        filter.doFilter(expired, response, chain);
        assertThat(response.getStatus()).isEqualTo(404);
        assertThat(chain.getRequest()).isNull();

        var invalid = authorizedRequest("agent-a.wrong-secret");
        invalid.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "idle-session");
        var unauthorized = new MockHttpServletResponse();
        filter.doFilter(invalid, unauthorized, new MockFilterChain());
        assertThat(unauthorized.getStatus()).isEqualTo(401);
    }

    @Test
    void rejectsMissingCredentialAndUntrustedOrigin() throws Exception {
        McpApiKeyAuthenticationFilter filter = filter();

        MockHttpServletResponse unauthorized = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("POST", "/mcp"), unauthorized, new MockFilterChain());
        assertThat(unauthorized.getStatus()).isEqualTo(401);
        assertThat(unauthorized.getHeader("WWW-Authenticate")).contains("Bearer");

        MockHttpServletRequest badOrigin = authorizedRequest("agent-a.secret-a");
        badOrigin.addHeader("Origin", "https://evil.example");
        MockHttpServletResponse forbidden = new MockHttpServletResponse();
        filter.doFilter(badOrigin, forbidden, new MockFilterChain());
        assertThat(forbidden.getStatus()).isEqualTo(403);
    }

    @Test
    void authenticatesEveryRequestAndPreventsCrossAgentSessionReuse() throws Exception {
        McpApiKeyAuthenticationFilter filter = filter();
        MockHttpServletRequest initialize = authorizedRequest("agent-a.secret-a");
        MockHttpServletResponse initialized = new MockHttpServletResponse();
        filter.doFilter(initialize, initialized, (request, response) -> {
            ((MockHttpServletResponse) response).setStatus(200);
            ((MockHttpServletResponse) response).setHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "session-a");
        });
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isEqualTo(new McpAgentPrincipal("agent-a", java.util.Map.of(1L, McpAccessLevel.READ_ONLY), false));

        SecurityContextHolder.clearContext();
        MockHttpServletRequest sameAgent = authorizedRequest("agent-a.secret-a");
        sameAgent.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "session-a");
        MockHttpServletResponse accepted = new MockHttpServletResponse();
        filter.doFilter(sameAgent, accepted, new MockFilterChain());
        assertThat(accepted.getStatus()).isEqualTo(200);

        SecurityContextHolder.clearContext();
        MockHttpServletRequest otherAgent = authorizedRequest("agent-b.secret-b");
        otherAgent.addHeader(McpApiKeyAuthenticationFilter.SESSION_HEADER, "session-a");
        MockHttpServletResponse rejected = new MockHttpServletResponse();
        filter.doFilter(otherAgent, rejected, new MockFilterChain());
        assertThat(rejected.getStatus()).isEqualTo(403);
    }

    private McpApiKeyAuthenticationFilter filter() {
        return filter(Clock.systemUTC());
    }

    private McpApiKeyAuthenticationFilter filter(Clock clock) {
        McpConfigurationService configuration = mock(McpConfigurationService.class);
        McpRuntimeConfig.Agent agentA = agent(1L, "agent-a", "secret-a", 1L);
        McpRuntimeConfig.Agent agentB = agent(2L, "agent-b", "secret-b", 2L);
        when(configuration.snapshot()).thenReturn(new McpRuntimeConfig(
                new McpRuntimeConfig.Settings(true, 100, 1_000, 50_000, 2_000_000,
                        20_000, 100_000, 30, 100, 500, 100, 500, 30, 1, 60),
                Set.of("https://trusted.example"),
                Map.of(agentA.agentId(), agentA, agentB.agentId(), agentB)
        ));
        return new McpApiKeyAuthenticationFilter(
                new McpApiKeyRegistry(configuration),
                new McpSessionOwnershipStore(configuration, clock),
                configuration,
                new SimpleMeterRegistry()
        );
    }

    private McpRuntimeConfig.Agent agent(long numericId, String id, String secret, long connectionId) {
        return new McpRuntimeConfig.Agent(
                numericId, id, new BCryptPasswordEncoder(4).encode(secret), true,
                false, false, Map.of(connectionId, McpAccessLevel.READ_ONLY), Instant.EPOCH, Instant.EPOCH
        );
    }

    private MockHttpServletRequest authorizedRequest(String credential) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/mcp");
        request.addHeader("Authorization", "Bearer " + credential);
        return request;
    }
}
