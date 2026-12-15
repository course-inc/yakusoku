//! The two ways yakusoku talks to TACHYON Field.
//!
//! - `GET /v1/me` turns Field's `/v1/erp/me` into the signed-in user and the
//!   tenants they can pick.
//! - `/field-api/*` forwards only the dedicated cancellation-fee API, its
//!   monthly totals and weekly email settings included (and the storefront
//!   profile, which holds the logo on the fee payment page, and a read-only
//!   customer search for picking the fee's recipient, and the writes of the
//!   cancellation-fee SMS and email templates). Field
//!   authorizes every call against the caller's own bearer, so yakusoku never
//!   holds a service token and cannot widen what an operator may do.

use axum::{
    body::{to_bytes, Body},
    extract::{Path, State},
    http::{header, HeaderMap, Method, Request, Response, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};

use crate::AppState;

const MAX_PROXY_BODY_BYTES: usize = 1024 * 1024;
/// Field attaches an extension's enabled flag per tenant. yakusoku lists every
/// tenant regardless; Field itself refuses fee actions the member lacks.
pub(crate) const PROFILE_EXTENSION_KEY: &str = "yakusoku";

pub async fn proxy_field_api(
    State(state): State<AppState>,
    Path(path): Path<String>,
    request: Request<Body>,
) -> Response<Body> {
    let path = format!("/{}", path.trim_start_matches('/'));
    if !is_allowed_request(request.method(), &path, request.uri().query()) {
        return json_error(StatusCode::NOT_FOUND, "Field API path is not available");
    }
    let Ok(mut url) = reqwest::Url::parse(&state.field_api_url) else {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "TACHYON_FIELD_API_URL is invalid");
    };
    url.set_path(&path);
    url.set_query(request.uri().query());

    let (parts, body) = request.into_parts();
    let Some(authorization) = caller_bearer(&parts.headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Bearer authentication is required");
    };
    let Some(operator_id) = header_text(&parts.headers, "x-operator-id") else {
        return json_error(StatusCode::BAD_REQUEST, "x-operator-id header is required");
    };
    let Ok(method) = reqwest::Method::from_bytes(parts.method.as_str().as_bytes()) else {
        return json_error(StatusCode::METHOD_NOT_ALLOWED, "Unsupported method");
    };
    let Ok(body) = to_bytes(body, MAX_PROXY_BODY_BYTES).await else {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Request body is too large");
    };

    let platform_id =
        header_text(&parts.headers, "x-platform-id").unwrap_or(state.platform_id.as_str());
    let mut outbound = state
        .http
        .request(method, url)
        .header(header::AUTHORIZATION, authorization)
        .header("x-operator-id", operator_id)
        .header("x-platform-id", platform_id);
    for name in [header::CONTENT_TYPE, header::ACCEPT] {
        if let Some(value) = parts.headers.get(&name) {
            outbound = outbound.header(name.as_str(), value.as_bytes());
        }
    }
    if let Some(value) = parts.headers.get("idempotency-key") {
        outbound = outbound.header("idempotency-key", value.as_bytes());
    }
    if !body.is_empty() {
        outbound = outbound.body(body);
    }

    let upstream = match outbound.send().await {
        Ok(response) => response,
        Err(error) => {
            tracing::warn!(%error, %path, "Field API request failed");
            return json_error(StatusCode::BAD_GATEWAY, "Field API request failed");
        }
    };
    // Field rejected the forwarded login, not the action. Tell the UI apart
    // from a permission denial so it can ask the operator to sign in again.
    if upstream.status() == reqwest::StatusCode::UNAUTHORIZED {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "error": "upstream_authentication_expired",
                "message": "Field authentication expired; sign in again",
            })),
        )
            .into_response();
    }
    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = upstream.headers().get(header::CONTENT_TYPE).cloned();
    let bytes = match upstream.bytes().await {
        Ok(bytes) => bytes,
        Err(error) => {
            tracing::warn!(%error, %path, "Field API response failed");
            return json_error(StatusCode::BAD_GATEWAY, "Field API response failed");
        }
    };
    let mut response = Response::builder().status(status);
    if let Some(content_type) = content_type {
        response = response.header(header::CONTENT_TYPE, content_type);
    }
    response
        .body(Body::from(bytes))
        .unwrap_or_else(|_| json_error(StatusCode::BAD_GATEWAY, "Field API response failed"))
}

/// The route rule below, plus the query rule of the template writes: Field
/// keeps quotation, invoice and cancellation-fee templates behind one path,
/// told apart by `?document=`. yakusoku may write only the cancellation-fee
/// ones, so any other query is refused before it reaches Field.
pub fn is_allowed_request(method: &Method, path: &str, query: Option<&str>) -> bool {
    if is_template_write(method, path) {
        return matches!(
            query,
            Some("document=cancel_fee_email" | "document=cancel_fee_sms")
        );
    }
    is_allowed_route(method, path)
}

/// Saving a cancellation-fee SMS or email template. Field has no write under
/// `/v1/cancellation-fees/templates`; its own settings screen saves them here.
fn is_template_write(method: &Method, path: &str) -> bool {
    if path == TEMPLATE_WRITE_PATH {
        return method == Method::POST;
    }
    path.strip_prefix(TEMPLATE_WRITE_PATH)
        .and_then(|rest| rest.strip_prefix('/'))
        .is_some_and(|id| is_id(id) && (method == Method::PUT || method == Method::DELETE))
}

const TEMPLATE_WRITE_PATH: &str = "/v1/erp/quotation-email/templates";

/// Only the dedicated cancellation-fee API. A general `/v1/invoices` route is
/// deliberately absent: yakusoku must not reach invoices it did not raise.
pub fn is_allowed_route(method: &Method, path: &str) -> bool {
    if path == "/v1/cancellation-fees" {
        return method == Method::GET || method == Method::POST;
    }
    if path == "/v1/cancellation-fees/templates" {
        return method == Method::GET;
    }
    // Monthly totals of the fees sent and collected. Read only.
    if path == "/v1/cancellation-fees/summary" {
        return method == Method::GET;
    }
    // Who gets Field's weekly email of unpaid and recently paid fees, and on
    // which day. Field sends the email; yakusoku only reads and saves this.
    if path == "/v1/cancellation-fees/digest-settings" {
        return method == Method::GET || method == Method::PUT;
    }
    // Sends that email now to the saved recipients, so a user can see it
    // without waiting for the weekday. Field sends it and limits repeats.
    if path == "/v1/cancellation-fees/digest-settings/send" {
        return method == Method::POST;
    }
    // The fee payment page shows the facility logo Field keeps on the
    // storefront profile; the logo screen reads it and saves it back whole.
    if path == "/v1/field/storefront-profile" {
        return method == Method::GET || method == Method::PUT;
    }
    // Candidates for the fee's recipient. Read only: a fee bills a snapshot
    // of the name and contact, and never writes to the customer ledger.
    if path == "/v1/storekit/customers" {
        return method == Method::GET;
    }
    let Some(rest) = path.strip_prefix("/v1/cancellation-fees/") else {
        return false;
    };
    let segments: Vec<&str> = rest.split('/').collect();
    match segments.as_slice() {
        [id] if is_fee_id(id) => method == Method::GET || method == Method::PATCH,
        [id, "fulfill" | "send" | "void"] if is_fee_id(id) => method == Method::POST,
        _ => false,
    }
}

/// Field's own sub-paths of `/v1/cancellation-fees/` are not fee ids, so a
/// method the routes above refuse cannot reach them through the id rule.
fn is_fee_id(value: &str) -> bool {
    !matches!(value, "templates" | "summary" | "digest-settings") && is_id(value)
}

fn is_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-'))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FieldProfile {
    user: FieldProfileUser,
    #[serde(default)]
    tenants: Vec<FieldProfileTenant>,
    default_tenant_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FieldProfileUser {
    id: String,
    email: Option<String>,
    username: String,
}

#[derive(Debug, Deserialize)]
struct FieldProfileTenant {
    id: String,
    name: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MeResponse {
    pub user: MeUser,
    pub tenants: Vec<MeTenant>,
    pub default_tenant_id: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct MeUser {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MeTenant {
    pub id: String,
    pub name: String,
    pub platform_id: String,
}

pub async fn get_me(State(state): State<AppState>, headers: HeaderMap) -> Response<Body> {
    let Some(authorization) = caller_bearer(&headers) else {
        return json_error(StatusCode::UNAUTHORIZED, "Bearer authentication is required");
    };
    let Ok(mut url) = reqwest::Url::parse(&state.field_api_url) else {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "TACHYON_FIELD_API_URL is invalid");
    };
    url.set_path("/v1/erp/me");
    url.query_pairs_mut()
        .append_pair("extensionKey", PROFILE_EXTENSION_KEY);

    let upstream = match state
        .http
        .get(url)
        .header(header::AUTHORIZATION, authorization)
        .header(header::ACCEPT, "application/json")
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            tracing::warn!(%error, "Field profile request failed");
            return json_error(StatusCode::BAD_GATEWAY, "Field profile request failed");
        }
    };
    if upstream.status() == reqwest::StatusCode::UNAUTHORIZED {
        return json_error(StatusCode::UNAUTHORIZED, "Field rejected the access token");
    }
    if !upstream.status().is_success() {
        tracing::warn!(status = %upstream.status(), "Field profile returned an error");
        return json_error(StatusCode::BAD_GATEWAY, "Field profile is unavailable");
    }
    match upstream.json::<FieldProfile>().await {
        Ok(profile) => Json(me_response(profile, &state.platform_id)).into_response(),
        Err(error) => {
            tracing::warn!(%error, "Field profile response was malformed");
            json_error(StatusCode::BAD_GATEWAY, "Field profile is unavailable")
        }
    }
}

fn me_response(profile: FieldProfile, platform_id: &str) -> MeResponse {
    let user = profile.user;
    MeResponse {
        user: MeUser {
            name: if user.username.trim().is_empty() {
                user.email.clone().unwrap_or_else(|| user.id.clone())
            } else {
                user.username
            },
            id: user.id,
            email: user.email,
        },
        tenants: profile
            .tenants
            .into_iter()
            .map(|tenant| MeTenant {
                id: tenant.id,
                name: tenant.name,
                platform_id: platform_id.to_string(),
            })
            .collect(),
        default_tenant_id: profile.default_tenant_id,
    }
}

pub fn caller_bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .filter(|value| {
            value
                .strip_prefix("Bearer ")
                .is_some_and(|token| !token.trim().is_empty())
        })
}

fn header_text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

pub fn json_error(status: StatusCode, message: &str) -> Response<Body> {
    (status, Json(serde_json::json!({ "message": message }))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_the_cancellation_fee_api() {
        assert!(is_allowed_route(&Method::GET, "/v1/cancellation-fees"));
        assert!(is_allowed_route(&Method::POST, "/v1/cancellation-fees"));
        assert!(is_allowed_route(&Method::GET, "/v1/cancellation-fees/templates"));
        assert!(is_allowed_route(&Method::GET, "/v1/cancellation-fees/inv_01"));
        assert!(is_allowed_route(&Method::PATCH, "/v1/cancellation-fees/inv_01"));
        for action in ["fulfill", "send", "void"] {
            let path = format!("/v1/cancellation-fees/inv_01/{action}");
            assert!(is_allowed_route(&Method::POST, &path), "{path}");
            assert!(!is_allowed_route(&Method::GET, &path), "{path}");
        }

        assert!(!is_allowed_route(&Method::DELETE, "/v1/cancellation-fees/inv_01"));
        assert!(!is_allowed_route(&Method::GET, "/v1/invoices"));
        assert!(!is_allowed_route(&Method::GET, "/v1/cancellation-fees/"));
        assert!(!is_allowed_route(&Method::GET, "/v1/cancellation-fees/../invoices"));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/inv_01/refund"));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/a/send/x"));
        assert!(is_allowed_route(&Method::GET, "/v1/cancellation-fees/summary"));
        assert!(!is_allowed_route(&Method::PATCH, "/v1/cancellation-fees/summary"));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/summary"));
        assert!(is_allowed_route(&Method::GET, "/v1/cancellation-fees/digest-settings"));
        assert!(is_allowed_route(&Method::PUT, "/v1/cancellation-fees/digest-settings"));
        assert!(!is_allowed_route(&Method::PATCH, "/v1/cancellation-fees/digest-settings"));
        assert!(!is_allowed_route(&Method::DELETE, "/v1/cancellation-fees/digest-settings"));
        assert!(is_allowed_route(&Method::POST, "/v1/cancellation-fees/digest-settings/send"));
        assert!(!is_allowed_route(&Method::GET, "/v1/cancellation-fees/digest-settings/send"));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/digest-settings/other"));
        assert!(!is_allowed_route(&Method::PATCH, "/v1/cancellation-fees/templates"));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/summary/send"));
        assert!(is_allowed_route(&Method::GET, "/v1/field/storefront-profile"));
        assert!(is_allowed_route(&Method::PUT, "/v1/field/storefront-profile"));
        assert!(!is_allowed_route(&Method::DELETE, "/v1/field/storefront-profile"));
        assert!(!is_allowed_route(&Method::PUT, "/v1/field/storefront-profile/logo"));
        assert!(is_allowed_route(&Method::GET, "/v1/storekit/customers"));
        assert!(!is_allowed_route(&Method::POST, "/v1/storekit/customers"));
        assert!(!is_allowed_route(&Method::GET, "/v1/storekit/customers/cus_01"));
        assert!(!is_allowed_route(&Method::DELETE, "/v1/storekit/customers/cus_01"));
    }

    #[test]
    fn template_writes_only_reach_the_cancellation_fee_documents() {
        let email = Some("document=cancel_fee_email");
        let sms = Some("document=cancel_fee_sms");
        let path = "/v1/erp/quotation-email/templates";
        assert!(is_allowed_request(&Method::POST, path, email));
        assert!(is_allowed_request(&Method::POST, path, sms));
        assert!(is_allowed_request(&Method::PUT, &format!("{path}/qemtpl_01"), sms));
        assert!(is_allowed_request(&Method::DELETE, &format!("{path}/qemtpl_01"), email));

        for query in [None, Some(""), Some("document=quotation"), Some("document=invoice"),
            Some("document=cancel_fee_email&document=quotation"), Some("document=cancel_fee_email&x=1")] {
            assert!(!is_allowed_request(&Method::POST, path, query), "{query:?}");
            assert!(!is_allowed_request(&Method::PUT, &format!("{path}/qemtpl_01"), query), "{query:?}");
        }
        assert!(!is_allowed_request(&Method::GET, path, email));
        assert!(!is_allowed_request(&Method::PUT, path, email));
        assert!(!is_allowed_request(&Method::POST, &format!("{path}/qemtpl_01"), email));
        assert!(!is_allowed_request(&Method::PUT, &format!("{path}/a/b"), email));
        assert!(!is_allowed_request(&Method::DELETE, &format!("{path}/"), email));
        assert!(!is_allowed_request(&Method::POST, "/v1/erp/quotation-email/send", email));
        // Other routes are unaffected by the query.
        assert!(is_allowed_request(&Method::GET, "/v1/cancellation-fees", Some("limit=100")));
    }

    #[test]
    fn me_lists_every_tenant_with_the_configured_platform() {
        let profile: FieldProfile = serde_json::from_value(serde_json::json!({
            "user": { "id": "us_1", "sub": "s", "email": "a@example.com", "username": "" },
            "tenants": [
                { "id": "tn_a", "name": "A", "extension": { "key": "yakusoku", "enabled": false } },
                { "id": "tn_b", "name": "B", "extension": { "key": "yakusoku", "enabled": true } }
            ],
            "defaultTenantId": "tn_b"
        }))
        .unwrap();

        let me = me_response(profile, "tn_platform");

        assert_eq!(me.user.name, "a@example.com");
        assert_eq!(me.tenants.len(), 2);
        assert!(me.tenants.iter().all(|tenant| tenant.platform_id == "tn_platform"));
        assert_eq!(me.default_tenant_id.as_deref(), Some("tn_b"));
    }

    #[test]
    fn bearer_must_be_present_and_non_empty() {
        let mut headers = HeaderMap::new();
        assert!(caller_bearer(&headers).is_none());
        headers.insert(header::AUTHORIZATION, "Bearer   ".parse().unwrap());
        assert!(caller_bearer(&headers).is_none());
        headers.insert(header::AUTHORIZATION, "Basic abc".parse().unwrap());
        assert!(caller_bearer(&headers).is_none());
        headers.insert(header::AUTHORIZATION, "Bearer abc".parse().unwrap());
        assert_eq!(caller_bearer(&headers), Some("Bearer abc"));
    }
}
