pub mod auth;
pub mod config;
pub mod demo;
pub mod field;

use std::{sync::Arc, time::Duration};

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, HeaderName, HeaderValue, Method, Response, StatusCode},
    middleware::{self, Next},
    routing::{any, get, post},
    Router,
};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    services::ServeDir,
    trace::TraceLayer,
};

use auth::{OidcJwtVerifier, StaticBearerVerifier, TokenVerifier};
use config::RuntimeConfig;
use field::{caller_bearer, json_error};

/// Sent on every call yakusoku makes to Field.
pub const USER_AGENT: &str = concat!("yakusoku-api/", env!("CARGO_PKG_VERSION"));

#[derive(Clone)]
pub struct AppState {
    pub http: reqwest::Client,
    pub field_api_url: String,
    pub tachyon_api_url: String,
    pub platform_id: String,
    pub verifier: Arc<dyn TokenVerifier>,
    /// The public demo's sign-in, when its account is configured.
    pub demo: Option<demo::DemoLogin>,
}

pub async fn build_app(config: RuntimeConfig) -> anyhow::Result<Router> {
    let verifier: Arc<dyn TokenVerifier> = match config.dev_bearer() {
        Some(token) => {
            tracing::warn!("YAKUSOKU_DEV_BEARER_TOKEN is set: OIDC verification is disabled");
            Arc::new(StaticBearerVerifier::new(token.to_string()))
        }
        None => Arc::new(OidcJwtVerifier::discover(config.auth_config()?).await?),
    };
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        // Field records the User-Agent on its request spans, so its traces
        // can tell yakusoku's calls apart from Field's own screens.
        .user_agent(USER_AGENT)
        .build()?;
    let state = AppState {
        http,
        field_api_url: config.field_api_url.trim_end_matches('/').to_string(),
        tachyon_api_url: config.tachyon_api_url.trim_end_matches('/').to_string(),
        platform_id: config.platform_id.clone(),
        verifier,
        demo: config.demo_login(),
    };
    if state.demo.is_none() {
        tracing::info!("demo login is not configured; the screen falls back to the in-browser demo");
    }

    let mut app = router(state);
    if config.ui_dir.is_dir() {
        let index = config.ui_dir.join("index.html");
        app = app.fallback_service(
            ServeDir::new(&config.ui_dir).fallback(tower_http::services::ServeFile::new(index)),
        );
    } else {
        tracing::info!(dir = %config.ui_dir.display(), "UI directory not found; serving API only");
    }
    if let Some(cors) = cors_layer(&config.allowed_origins())? {
        app = app.layer(cors);
    }
    Ok(app.layer(TraceLayer::new_for_http()))
}

/// The UI on Cloudflare and the API on Lambda live on different origins.
/// Only the listed origins may call, and no cookies are involved: the bearer
/// travels in `Authorization`.
fn cors_layer(origins: &[String]) -> anyhow::Result<Option<CorsLayer>> {
    if origins.is_empty() {
        return Ok(None);
    }
    let origins = origins
        .iter()
        .map(|origin| HeaderValue::from_str(origin))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Some(
        CorsLayer::new()
            .allow_origin(AllowOrigin::list(origins))
            // PUT saves the logo, the weekly email settings and a template; DELETE
            // removes the logo or a template.
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([
                header::AUTHORIZATION,
                header::CONTENT_TYPE,
                header::ACCEPT,
                HeaderName::from_static("x-operator-id"),
                HeaderName::from_static("x-platform-id"),
                HeaderName::from_static("idempotency-key"),
            ])
            .max_age(Duration::from_secs(600)),
    ))
}

pub fn router(state: AppState) -> Router {
    let protected = Router::new()
        .route("/v1/me", get(field::get_me))
        .route("/field-api/*path", any(field::proxy_field_api))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_bearer));

    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/healthz", get(|| async { "ok" }))
        .route(demo::PATH, post(demo::start_demo_login))
        .merge(protected)
        .with_state(state)
}

/// Rejects any request whose bearer the configured verifier does not accept.
/// The same bearer is then forwarded to Field, which makes its own decision.
async fn require_bearer(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response<Body> {
    let Some(token) = caller_bearer(request.headers()).and_then(|value| value.strip_prefix("Bearer "))
    else {
        return json_error(StatusCode::UNAUTHORIZED, "Bearer authentication is required");
    };
    match state.verifier.verify(token.trim()) {
        Ok(principal) => {
            let mut request = request;
            request.extensions_mut().insert(principal);
            next.run(request).await
        }
        Err(error) => {
            tracing::info!(reason = error.category(), "rejected bearer token");
            json_error(StatusCode::UNAUTHORIZED, "Bearer token is invalid")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::Request, response::IntoResponse};
    use tower::ServiceExt;

    fn state() -> AppState {
        AppState {
            http: reqwest::Client::new(),
            // Port 9 (discard) refuses connections, so a forwarded call fails fast.
            field_api_url: "http://127.0.0.1:9".to_string(),
            tachyon_api_url: "http://127.0.0.1:9".to_string(),
            platform_id: "tn_test".to_string(),
            verifier: Arc::new(StaticBearerVerifier::new("good".to_string())),
            demo: None,
        }
    }

    async fn status(request: Request<Body>) -> StatusCode {
        router(state()).oneshot(request).await.unwrap().status()
    }

    #[tokio::test]
    async fn health_is_public() {
        let request = Request::get("/health").body(Body::empty()).unwrap();
        assert_eq!(status(request).await, StatusCode::OK);
    }

    #[tokio::test]
    async fn protected_routes_need_a_valid_bearer() {
        for path in ["/v1/me", "/field-api/v1/cancellation-fees"] {
            let missing = Request::get(path).body(Body::empty()).unwrap();
            assert_eq!(status(missing).await, StatusCode::UNAUTHORIZED, "{path}");

            let wrong = Request::get(path)
                .header("authorization", "Bearer bad")
                .body(Body::empty())
                .unwrap();
            assert_eq!(status(wrong).await, StatusCode::UNAUTHORIZED, "{path}");
        }
    }

    #[tokio::test]
    async fn proxy_refuses_routes_outside_the_fee_api() {
        let request = Request::get("/field-api/v1/invoices")
            .header("authorization", "Bearer good")
            .header("x-operator-id", "tn_a")
            .body(Body::empty())
            .unwrap();
        assert_eq!(status(request).await, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn proxy_needs_a_tenant() {
        let request = Request::get("/field-api/v1/cancellation-fees")
            .header("authorization", "Bearer good")
            .body(Body::empty())
            .unwrap();
        assert_eq!(status(request).await, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn browser_may_send_every_method_the_proxy_forwards() {
        let origin = "https://yakusoku.example";
        let cors = cors_layer(&[origin.to_string()]).unwrap().unwrap();
        for method in ["GET", "POST", "PUT", "PATCH"] {
            let preflight = Request::builder()
                .method(Method::OPTIONS)
                .uri("/field-api/v1/cancellation-fees/digest-settings")
                .header(header::ORIGIN, origin)
                .header(header::ACCESS_CONTROL_REQUEST_METHOD, method)
                .body(Body::empty())
                .unwrap();
            let response = router(state()).layer(cors.clone()).oneshot(preflight).await.unwrap();
            let allowed = response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_METHODS)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
                .to_string();
            assert!(allowed.split(',').any(|item| item.trim() == method), "{method}: {allowed}");
        }
    }

    /// Cognito and Field's `/v1/erp/me` on one local port.
    async fn fake_upstream(access_token: &'static str, tenants: &'static [&'static str]) -> String {
        let app = Router::new()
            .route(
                "/",
                post(move || async move {
                    axum::Json(serde_json::json!({
                        "AuthenticationResult": {
                            "AccessToken": access_token,
                            "ExpiresIn": 3600,
                            "IdToken": "id",
                            "RefreshToken": "refresh",
                            "TokenType": "Bearer"
                        }
                    }))
                }),
            )
            .route(
                "/v1/erp/me",
                get(move |headers: axum::http::HeaderMap| async move {
                    if headers.get("authorization").and_then(|v| v.to_str().ok())
                        != Some(&format!("Bearer {access_token}"))
                    {
                        return StatusCode::UNAUTHORIZED.into_response();
                    }
                    let tenants: Vec<_> = tenants
                        .iter()
                        .map(|id| serde_json::json!({ "id": id, "name": id }))
                        .collect();
                    axum::Json(serde_json::json!({
                        "user": { "id": "us_demo", "email": null, "username": "demo" },
                        "tenants": tenants
                    }))
                    .into_response()
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    async fn demo_login(
        access_token: &'static str,
        tenants: &'static [&'static str],
    ) -> StatusCode {
        let upstream = fake_upstream(access_token, tenants).await;
        let mut state = state();
        state.field_api_url = upstream.clone();
        state.demo = Some(demo::DemoLogin::new(
            format!("{upstream}/"),
            "client".into(),
            "demo".into(),
            "pw".into(),
            "tn_demo".into(),
        ));
        let request = Request::post(demo::PATH).body(Body::empty()).unwrap();
        let response = router(state).oneshot(request).await.unwrap();
        let status = response.status();
        if status == StatusCode::OK {
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        }
        status
    }

    #[tokio::test]
    async fn demo_login_is_unavailable_until_configured() {
        let request = Request::post(demo::PATH).body(Body::empty()).unwrap();
        assert_eq!(status(request).await, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn demo_login_hands_out_a_session_only_for_the_demo_tenant_alone() {
        assert_eq!(demo_login("good", &["tn_demo"]).await, StatusCode::OK);
        assert_eq!(
            demo_login("good", &["tn_demo", "tn_customer"]).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            demo_login("good", &["tn_customer"]).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            demo_login("good", &[]).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
        // A token this API would not accept is never handed out.
        assert_eq!(
            demo_login("other", &["tn_demo"]).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    /// The `platformId` of each tenant `/v1/me` lists, in order.
    async fn me_platforms(tachyon_api_url: Option<String>) -> Vec<String> {
        let mut state = state();
        state.field_api_url = fake_upstream("good", &["tn_a", "tn_b", "tn_c"]).await;
        if let Some(url) = tachyon_api_url {
            state.tachyon_api_url = url;
        }
        let request = Request::get("/v1/me")
            .header("authorization", "Bearer good")
            .body(Body::empty())
            .unwrap();
        let response = router(state).oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let me: serde_json::Value = serde_json::from_slice(&body).unwrap();
        me["tenants"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tenant| tenant["platformId"].as_str().unwrap().to_string())
            .collect()
    }

    #[tokio::test]
    async fn me_gives_each_tenant_its_own_platform() {
        let app = Router::new().route(
            "/v1/me",
            get(|headers: axum::http::HeaderMap| async move {
                // The caller's own bearer, and no tenant scope.
                if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some("Bearer good")
                    || headers.contains_key("x-operator-id")
                    || headers.contains_key("x-platform-id")
                {
                    return StatusCode::BAD_REQUEST.into_response();
                }
                axum::Json(serde_json::json!({
                    "user": { "id": "us_1" },
                    "tenants": [
                        { "id": "tn_a", "platform_id": "tn_sandbox", "parent_tenant_id": "tn_sandbox" },
                        { "id": "tn_b", "platform_id": "tn_root", "parent_tenant_id": "tn_operator" }
                    ]
                }))
                .into_response()
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        // tn_b is nested under an operator; tn_c is not in Tachyon's answer.
        assert_eq!(
            me_platforms(Some(format!("http://{addr}"))).await,
            ["tn_sandbox", "tn_operator", "tn_test"]
        );
    }

    #[tokio::test]
    async fn me_still_lists_tenants_when_tachyon_is_unreachable() {
        assert_eq!(me_platforms(None).await, ["tn_test", "tn_test", "tn_test"]);
    }

    /// Field's `/v1/erp/me` with three tenants, and a fee list that refuses
    /// `tn_denied` and fails on `tn_broken`.
    async fn fee_access_upstream() -> String {
        let app = Router::new()
            .route(
                "/v1/erp/me",
                get(|| async {
                    axum::Json(serde_json::json!({
                        "user": { "id": "us_1", "email": null, "username": "u" },
                        "tenants": [
                            { "id": "tn_ok", "name": "ok" },
                            { "id": "tn_denied", "name": "denied" },
                            { "id": "tn_broken", "name": "broken" }
                        ],
                        "defaultTenantId": "tn_denied"
                    }))
                }),
            )
            .route(
                "/v1/cancellation-fees",
                get(|headers: axum::http::HeaderMap, uri: axum::http::Uri| async move {
                    let text = |name: &str| {
                        headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string()
                    };
                    // The caller's own bearer, scoped to the tenant and its platform.
                    if text("authorization") != "Bearer good"
                        || text("x-platform-id") != "tn_test"
                        || uri.query() != Some("limit=1")
                    {
                        return StatusCode::BAD_REQUEST;
                    }
                    match text("x-operator-id").as_str() {
                        "tn_ok" => StatusCode::OK,
                        "tn_denied" => StatusCode::FORBIDDEN,
                        _ => StatusCode::INTERNAL_SERVER_ERROR,
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn me_leaves_out_tenants_whose_fees_field_refuses() {
        let mut state = state();
        state.field_api_url = fee_access_upstream().await;
        let request = Request::get("/v1/me")
            .header("authorization", "Bearer good")
            .body(Body::empty())
            .unwrap();
        let response = router(state).oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let me: serde_json::Value = serde_json::from_slice(&body).unwrap();
        let ids: Vec<_> = me["tenants"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tenant| tenant["id"].as_str().unwrap())
            .collect();
        // A refusal hides the tenant; a failed check keeps it.
        assert_eq!(ids, ["tn_ok", "tn_broken"]);
        assert!(me["defaultTenantId"].is_null(), "the default was hidden");
    }

    #[tokio::test]
    async fn accepted_request_reaches_field() {
        let request = Request::get("/field-api/v1/cancellation-fees")
            .header("authorization", "Bearer good")
            .header("x-operator-id", "tn_a")
            .body(Body::empty())
            .unwrap();
        // Field is unreachable in the test, so getting past auth means 502.
        assert_eq!(status(request).await, StatusCode::BAD_GATEWAY);
    }
}
