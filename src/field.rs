//! The two ways yakusoku talks to TACHYON Field.
//!
//! - `GET /v1/me` turns Field's `/v1/erp/me` into the signed-in user and the
//!   tenants they can pick, each with its platform from Tachyon's `/v1/me`.
//!   A tenant whose cancellation fees Field refuses to list is left out.
//! - `/field-api/*` forwards only the dedicated cancellation-fee API, its
//!   monthly totals, weekly email settings, message templates and payment-page
//!   logo included (and a read-only customer search for picking the fee's
//!   recipient). Field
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
use std::{collections::HashMap, time::Duration};

use crate::AppState;

const MAX_PROXY_BODY_BYTES: usize = 1024 * 1024;
const PLATFORM_LOOKUP_TIMEOUT: Duration = Duration::from_secs(5);
const FEE_ACCESS_TIMEOUT: Duration = Duration::from_secs(5);
/// Field attaches an extension's enabled flag per tenant. yakusoku ignores it
/// and asks Field per tenant whether the member may list cancellation fees.
pub(crate) const PROFILE_EXTENSION_KEY: &str = "yakusoku";

pub async fn proxy_field_api(
    State(state): State<AppState>,
    Path(path): Path<String>,
    request: Request<Body>,
) -> Response<Body> {
    let path = format!("/{}", path.trim_start_matches('/'));
    if !is_allowed_route(request.method(), &path) {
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

/// Only the dedicated cancellation-fee API. A general `/v1/invoices` route is
/// deliberately absent: yakusoku must not reach invoices it did not raise.
pub fn is_allowed_route(method: &Method, path: &str) -> bool {
    if path == "/v1/cancellation-fees" {
        return method == Method::GET || method == Method::POST;
    }
    // SMS and email wording. Field keeps these apart from its quotation and
    // invoice templates.
    if path == "/v1/cancellation-fees/templates" {
        return method == Method::GET || method == Method::POST;
    }
    if let Some(id) = path.strip_prefix("/v1/cancellation-fees/templates/") {
        return is_id(id) && (method == Method::PUT || method == Method::DELETE);
    }
    // The facility logo on the fee payment page.
    if path == "/v1/cancellation-fees/logo" {
        return method == Method::GET || method == Method::PUT || method == Method::DELETE;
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
    !matches!(value, "templates" | "logo" | "summary" | "digest-settings") && is_id(value)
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

    let profile_request = state
        .http
        .get(url)
        .header(header::AUTHORIZATION, authorization)
        .header(header::ACCEPT, "application/json")
        .send();
    let (upstream, platforms) =
        tokio::join!(profile_request, tenant_platforms(&state, authorization));
    let upstream = match upstream {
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
        Ok(profile) => {
            let me = me_response(profile, &platforms, &state.platform_id);
            Json(without_fee_denied_tenants(&state, authorization, me).await).into_response()
        }
        Err(error) => {
            tracing::warn!(%error, "Field profile response was malformed");
            json_error(StatusCode::BAD_GATEWAY, "Field profile is unavailable")
        }
    }
}

#[derive(Debug, Deserialize)]
struct TachyonProfile {
    tenants: Vec<TachyonTenant>,
}

#[derive(Debug, Deserialize)]
struct TachyonTenant {
    id: String,
    platform_id: Option<String>,
    parent_tenant_id: Option<String>,
}

/// Which platform each of the caller's tenants is under. Tenants live under
/// more than one, and Tachyon refuses every action of a member who is not an
/// administrator when `x-platform-id` names another one. Empty when Tachyon
/// cannot answer.
async fn tenant_platforms(state: &AppState, authorization: &str) -> HashMap<String, String> {
    let profile = async {
        state
            .http
            .get(format!("{}/v1/me", state.tachyon_api_url))
            .timeout(PLATFORM_LOOKUP_TIMEOUT)
            .header(header::AUTHORIZATION, authorization)
            .header(header::ACCEPT, "application/json")
            .send()
            .await?
            .error_for_status()?
            .json::<TachyonProfile>()
            .await
    };
    match profile.await {
        Ok(profile) => platforms_by_tenant(profile),
        Err(error) => {
            tracing::warn!(%error, "Tachyon profile is unavailable; using the default platform");
            HashMap::new()
        }
    }
}

/// Tachyon scopes a tenant nested under another operator to that operator, so
/// the direct parent comes before the root platform.
fn platforms_by_tenant(profile: TachyonProfile) -> HashMap<String, String> {
    profile
        .tenants
        .into_iter()
        .filter_map(|tenant| {
            let platform = tenant.parent_tenant_id.or(tenant.platform_id)?;
            Some((tenant.id, platform))
        })
        .collect()
}

fn me_response(
    profile: FieldProfile,
    platforms: &HashMap<String, String>,
    default_platform_id: &str,
) -> MeResponse {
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
                platform_id: platforms
                    .get(&tenant.id)
                    .map_or(default_platform_id, String::as_str)
                    .to_string(),
                id: tenant.id,
                name: tenant.name,
            })
            .collect(),
        default_tenant_id: profile.default_tenant_id,
    }
}

/// Drops the tenants where Field refuses the caller the cancellation-fee list,
/// so the picker offers only tenants yakusoku can open. Each tenant is asked
/// with its own platform, the same way the screens will call it.
async fn without_fee_denied_tenants(
    state: &AppState,
    authorization: &str,
    mut me: MeResponse,
) -> MeResponse {
    let mut checks = tokio::task::JoinSet::new();
    for (index, tenant) in me.tenants.iter().enumerate() {
        let http = state.http.clone();
        let field_api_url = state.field_api_url.clone();
        let authorization = authorization.to_string();
        let tenant_id = tenant.id.clone();
        let platform_id = tenant.platform_id.clone();
        checks.spawn(async move {
            let denied =
                fee_list_denied(&http, &field_api_url, &authorization, &tenant_id, &platform_id)
                    .await;
            (index, denied)
        });
    }
    let mut denied = vec![false; me.tenants.len()];
    while let Some(result) = checks.join_next().await {
        if let Ok((index, is_denied)) = result {
            denied[index] = is_denied;
        }
    }
    let mut index = 0;
    me.tenants.retain(|_| {
        let keep = !denied[index];
        index += 1;
        keep
    });
    if me
        .default_tenant_id
        .as_ref()
        .is_some_and(|id| !me.tenants.iter().any(|tenant| &tenant.id == id))
    {
        me.default_tenant_id = None;
    }
    me
}

/// Whether Field answers 403 to listing this tenant's cancellation fees. Any
/// other answer, a timeout or an error included, keeps the tenant, so a Field
/// hiccup never empties the picker; the screen still explains a refusal.
async fn fee_list_denied(
    http: &reqwest::Client,
    field_api_url: &str,
    authorization: &str,
    tenant_id: &str,
    platform_id: &str,
) -> bool {
    let Ok(mut url) = reqwest::Url::parse(field_api_url) else {
        return false;
    };
    url.set_path("/v1/cancellation-fees");
    url.query_pairs_mut().append_pair("limit", "1");
    let response = http
        .get(url)
        .timeout(FEE_ACCESS_TIMEOUT)
        .header(header::AUTHORIZATION, authorization)
        .header(header::ACCEPT, "application/json")
        .header("x-operator-id", tenant_id)
        .header("x-platform-id", platform_id)
        .send()
        .await;
    match response {
        Ok(response) if response.status() == reqwest::StatusCode::FORBIDDEN => {
            tracing::info!(tenant_id, "hiding a tenant without cancellation-fee access");
            true
        }
        Ok(_) => false,
        Err(error) => {
            tracing::warn!(%error, tenant_id, "cancellation-fee access check failed; keeping the tenant");
            false
        }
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
        assert!(is_allowed_route(&Method::GET, "/v1/storekit/customers"));
        assert!(!is_allowed_route(&Method::POST, "/v1/storekit/customers"));
        assert!(!is_allowed_route(&Method::GET, "/v1/storekit/customers/cus_01"));
        assert!(!is_allowed_route(&Method::DELETE, "/v1/storekit/customers/cus_01"));
    }

    #[test]
    fn templates_and_the_logo_are_written_through_the_cancellation_fee_api_only() {
        let templates = "/v1/cancellation-fees/templates";
        assert!(is_allowed_route(&Method::POST, templates));
        assert!(!is_allowed_route(&Method::PUT, templates));
        assert!(!is_allowed_route(&Method::DELETE, templates));
        let template = "/v1/cancellation-fees/templates/qemtpl_01";
        assert!(is_allowed_route(&Method::PUT, template));
        assert!(is_allowed_route(&Method::DELETE, template));
        assert!(!is_allowed_route(&Method::GET, template));
        assert!(!is_allowed_route(&Method::POST, template));
        assert!(!is_allowed_route(&Method::PUT, "/v1/cancellation-fees/templates/"));
        assert!(!is_allowed_route(&Method::PUT, "/v1/cancellation-fees/templates/a/b"));

        let logo = "/v1/cancellation-fees/logo";
        for method in [Method::GET, Method::PUT, Method::DELETE] {
            assert!(is_allowed_route(&method, logo), "{method}");
        }
        assert!(!is_allowed_route(&Method::PATCH, logo));
        assert!(!is_allowed_route(&Method::POST, "/v1/cancellation-fees/logo/send"));

        // The shared records behind them stay out of reach.
        assert!(!is_allowed_route(&Method::POST, "/v1/erp/quotation-email/templates"));
        assert!(!is_allowed_route(&Method::PUT, "/v1/erp/quotation-email/templates/qemtpl_01"));
        assert!(!is_allowed_route(&Method::GET, "/v1/field/storefront-profile"));
        assert!(!is_allowed_route(&Method::PUT, "/v1/field/storefront-profile"));
    }

    #[test]
    fn me_lists_every_tenant_whatever_its_extension_says() {
        let profile: FieldProfile = serde_json::from_value(serde_json::json!({
            "user": { "id": "us_1", "sub": "s", "email": "a@example.com", "username": "" },
            "tenants": [
                { "id": "tn_a", "name": "A", "extension": { "key": "yakusoku", "enabled": false } },
                { "id": "tn_b", "name": "B", "extension": { "key": "yakusoku", "enabled": true } }
            ],
            "defaultTenantId": "tn_b"
        }))
        .unwrap();

        let me = me_response(profile, &HashMap::new(), "tn_platform");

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
