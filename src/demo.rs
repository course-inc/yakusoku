//! One-click sign-in to the public demo tenant, the way Field's own demo works.
//!
//! The browser never sees the demo account's password: it asks this route,
//! which signs in to Cognito with the account set in
//! `YAKUSOKU_DEMO_LOGIN_USERNAME` / `YAKUSOKU_DEMO_LOGIN_PASSWORD` and returns
//! Cognito's session. From then on the demo is an ordinary login: the access
//! token goes to Field, and Field decides what it may do.
//!
//! Before handing a session out, the route checks that the account belongs to
//! the demo tenant (`YAKUSOKU_DEMO_TENANT_ID`) and to no other tenant, so a
//! mistaken account can never put a customer's tenant behind a public link.
//! Field itself keeps the demo tenant from emailing or texting real people.
//! Anything missing or unexpected answers 503, and the screen falls back to
//! the in-browser demo.

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderValue, Response, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};

use crate::{field::json_error, AppState};

pub const PATH: &str = "/v1/public/demo/login";
const INITIATE_AUTH_TARGET: &str = "AWSCognitoIdentityProviderService.InitiateAuth";
/// Sign-ins per minute for each API process.
pub const LOGINS_PER_MINUTE: u32 = 30;

#[derive(Clone)]
pub struct DemoLogin {
    pub cognito_endpoint: String,
    pub client_id: String,
    pub username: String,
    pub password: String,
    pub tenant_id: String,
    limiter: Arc<Mutex<Window>>,
}

impl std::fmt::Debug for DemoLogin {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DemoLogin")
            .field("cognito_endpoint", &self.cognito_endpoint)
            .field("client_id", &self.client_id)
            .field("tenant_id", &self.tenant_id)
            .finish_non_exhaustive()
    }
}

impl DemoLogin {
    pub fn new(
        cognito_endpoint: String,
        client_id: String,
        username: String,
        password: String,
        tenant_id: String,
    ) -> Self {
        Self {
            cognito_endpoint,
            client_id,
            username,
            password,
            tenant_id,
            limiter: Arc::new(Mutex::new(Window::default())),
        }
    }

    fn take_slot(&self, now: Instant) -> bool {
        self.limiter
            .lock()
            .map(|mut window| window.take(now, LOGINS_PER_MINUTE))
            .unwrap_or(false)
    }
}

/// A fixed one-minute window. Lambda runs several processes, so the real cap
/// is this times their number; Cognito and Field have their own limits too.
#[derive(Debug, Default)]
struct Window {
    started: Option<Instant>,
    used: u32,
}

impl Window {
    fn take(&mut self, now: Instant, limit: u32) -> bool {
        match self.started {
            Some(started) if now.duration_since(started) < Duration::from_secs(60) => {}
            _ => {
                self.started = Some(now);
                self.used = 0;
            }
        }
        if self.used >= limit {
            return false;
        }
        self.used += 1;
        true
    }
}

/// The Cognito endpoint of a Cognito issuer URL
/// (`https://cognito-idp.<region>.amazonaws.com/<pool>`).
pub fn cognito_endpoint(issuer_url: &str) -> Option<String> {
    let url = reqwest::Url::parse(issuer_url).ok()?;
    let host = url.host_str()?;
    (url.scheme() == "https"
        && host.starts_with("cognito-idp.")
        && host.ends_with(".amazonaws.com"))
    .then(|| format!("https://{host}/"))
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct InitiateAuth<'a> {
    auth_flow: &'static str,
    client_id: &'a str,
    auth_parameters: AuthParameters<'a>,
}

#[derive(Serialize)]
struct AuthParameters<'a> {
    #[serde(rename = "USERNAME")]
    username: &'a str,
    #[serde(rename = "PASSWORD")]
    password: &'a str,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct DemoSession {
    pub authentication_result: AuthenticationResult,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "PascalCase")]
pub struct AuthenticationResult {
    pub access_token: String,
    pub expires_in: u64,
    pub id_token: String,
    pub refresh_token: String,
    pub token_type: String,
}

#[derive(Debug, Deserialize)]
struct FieldTenants {
    #[serde(default)]
    tenants: Vec<FieldTenant>,
}

#[derive(Debug, Deserialize)]
struct FieldTenant {
    id: String,
}

fn unavailable(reason: &'static str) -> Response<Body> {
    tracing::warn!(reason, "demo login is unavailable");
    json_error(
        StatusCode::SERVICE_UNAVAILABLE,
        "The demo is not available right now",
    )
}

pub async fn start_demo_login(State(state): State<AppState>) -> Response<Body> {
    let Some(demo) = state.demo.as_ref() else {
        return unavailable("not_configured");
    };
    if !demo.take_slot(Instant::now()) {
        return json_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many demo sign-ins; try again shortly",
        );
    }

    let request = InitiateAuth {
        auth_flow: "USER_PASSWORD_AUTH",
        client_id: &demo.client_id,
        auth_parameters: AuthParameters {
            username: &demo.username,
            password: &demo.password,
        },
    };
    let response = match state
        .http
        .post(&demo.cognito_endpoint)
        .header("x-amz-target", INITIATE_AUTH_TARGET)
        .header(header::CONTENT_TYPE, "application/x-amz-json-1.1")
        .json(&request)
        .send()
        .await
    {
        Ok(response) if response.status().is_success() => response,
        Ok(_) => return unavailable("cognito_rejected"),
        Err(_) => return unavailable("cognito_unreachable"),
    };
    let session = match response.json::<DemoSession>().await {
        Ok(session)
            if !session.authentication_result.access_token.is_empty()
                && !session.authentication_result.refresh_token.is_empty()
                && session
                    .authentication_result
                    .token_type
                    .eq_ignore_ascii_case("bearer") =>
        {
            session
        }
        // Includes a challenge such as NEW_PASSWORD_REQUIRED.
        _ => return unavailable("cognito_incomplete_session"),
    };

    // The token must be one this API accepts, or the demo would fail later.
    if state
        .verifier
        .verify(&session.authentication_result.access_token)
        .is_err()
    {
        return unavailable("token_not_accepted");
    }
    match demo_account_tenants(&state, &session.authentication_result.access_token).await {
        Some(tenants) if tenants == [demo.tenant_id.as_str()] => {}
        Some(_) => return unavailable("account_reaches_other_tenants"),
        None => return unavailable("account_tenants_unknown"),
    }

    let mut response = Json(session).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn demo_account_tenants(state: &AppState, access_token: &str) -> Option<Vec<String>> {
    let mut url = reqwest::Url::parse(&state.field_api_url).ok()?;
    url.set_path("/v1/erp/me");
    // The same request as the screen's own profile lookup (`field::get_me`).
    url.query_pairs_mut()
        .append_pair("extensionKey", crate::field::PROFILE_EXTENSION_KEY);
    let response = match state
        .http
        .get(url)
        .bearer_auth(access_token)
        .header(header::ACCEPT, "application/json")
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            tracing::warn!(%error, "demo account profile request failed");
            return None;
        }
    };
    if !response.status().is_success() {
        tracing::warn!(status = %response.status(), "demo account profile returned an error");
        return None;
    }
    let profile = match response.json::<FieldTenants>().await {
        Ok(profile) => profile,
        Err(error) => {
            tracing::warn!(%error, "demo account profile response was malformed");
            return None;
        }
    };
    let mut ids: Vec<String> = profile
        .tenants
        .into_iter()
        .map(|tenant| tenant.id)
        .collect();
    ids.sort();
    ids.dedup();
    Some(ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_endpoint_comes_from_a_cognito_issuer_only() {
        assert_eq!(
            cognito_endpoint(
                "https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_8Ga4bK5M4"
            )
            .as_deref(),
            Some("https://cognito-idp.ap-northeast-1.amazonaws.com/")
        );
        assert_eq!(cognito_endpoint("https://auth.example.com/pool"), None);
        assert_eq!(
            cognito_endpoint("http://cognito-idp.ap-northeast-1.amazonaws.com/p"),
            None
        );
        assert_eq!(cognito_endpoint("not a url"), None);
    }

    #[test]
    fn sign_ins_are_capped_per_minute() {
        let mut window = Window::default();
        let start = Instant::now();
        for _ in 0..3 {
            assert!(window.take(start, 3));
        }
        assert!(!window.take(start + Duration::from_secs(59), 3));
        assert!(window.take(start + Duration::from_secs(60), 3));
    }

    #[test]
    fn the_password_never_shows_in_debug_output() {
        let demo = DemoLogin::new(
            "https://cognito-idp.ap-northeast-1.amazonaws.com/".into(),
            "client".into(),
            "demo@example.com".into(),
            "very-secret".into(),
            "tn_demo".into(),
        );
        let shown = format!("{demo:?}");
        assert!(!shown.contains("very-secret"), "{shown}");
        assert!(!shown.contains("demo@example.com"), "{shown}");
    }
}
