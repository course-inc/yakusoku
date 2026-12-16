use std::{collections::HashSet, net::SocketAddr, path::PathBuf};

use clap::Parser;

use crate::auth::{AuthConfig, AuthConfigError};
use crate::demo::{cognito_endpoint, DemoLogin};

pub const DEFAULT_FIELD_API_URL: &str = "https://tachyon-field-api.txcloud.app";
pub const DEFAULT_TACHYON_API_URL: &str = "https://api.n1.tachy.one";
/// Tachyon production platform, for a tenant whose own platform is unknown.
pub const DEFAULT_PLATFORM_ID: &str = "tn_01hjjn348rn3t49zz6hvmfq67p";

#[derive(Debug, Clone, Parser)]
#[command(name = "yakusoku", about = "TACHYON Field cancellation-fee collection app")]
pub struct RuntimeConfig {
    #[arg(long, env = "BIND_ADDR", default_value = "127.0.0.1:8080")]
    pub bind_addr: SocketAddr,

    /// TACHYON Field API base URL.
    #[arg(long, env = "TACHYON_FIELD_API_URL", default_value = DEFAULT_FIELD_API_URL)]
    pub field_api_url: String,

    /// Tachyon API base URL. Its profile says which platform each tenant is
    /// under.
    #[arg(long, env = "TACHYON_API_URL", default_value = DEFAULT_TACHYON_API_URL)]
    pub tachyon_api_url: String,

    /// Platform id for a tenant Tachyon's profile does not resolve.
    #[arg(long, env = "YAKUSOKU_PLATFORM_ID", default_value = DEFAULT_PLATFORM_ID)]
    pub platform_id: String,

    /// OIDC issuer that signs operator access tokens.
    #[arg(long, env = "OIDC_ISSUER_URL")]
    pub oidc_issuer_url: Option<String>,

    /// Alias of `OIDC_ISSUER_URL`, matching courseboard's deployment config.
    #[arg(long, env = "TACHYON_AUTH_ISSUER_URL")]
    pub tachyon_auth_issuer_url: Option<String>,

    #[arg(long, env = "EXPECTED_AUDIENCE")]
    pub expected_audience: Option<String>,

    /// Comma-separated allowlist of client ids.
    #[arg(long, env = "EXPECTED_CLIENT_ID")]
    pub expected_client_id: Option<String>,

    /// Local development only: accept exactly this bearer instead of OIDC.
    #[arg(long, env = "YAKUSOKU_DEV_BEARER_TOKEN")]
    pub dev_bearer_token: Option<String>,

    /// Comma-separated browser origins allowed to call the API when the UI is
    /// hosted elsewhere (e.g. `https://yakusoku.txcloud.app`). Empty: no CORS.
    #[arg(long, env = "YAKUSOKU_ALLOWED_ORIGINS")]
    pub allowed_origins: Option<String>,

    /// The public demo's TACHYON account. Both come from secrets; with either
    /// missing, `/v1/public/demo/login` answers 503 and the screen runs its
    /// in-browser demo instead.
    #[arg(long, env = "YAKUSOKU_DEMO_LOGIN_USERNAME", hide_env_values = true)]
    pub demo_login_username: Option<String>,

    #[arg(long, env = "YAKUSOKU_DEMO_LOGIN_PASSWORD", hide_env_values = true)]
    pub demo_login_password: Option<String>,

    /// The only tenant the demo account may belong to.
    #[arg(long, env = "YAKUSOKU_DEMO_TENANT_ID")]
    pub demo_tenant_id: Option<String>,

    /// Built UI to serve at `/`. Skipped when the directory does not exist.
    #[arg(long, env = "YAKUSOKU_UI_DIR", default_value = "ui/dist")]
    pub ui_dir: PathBuf,
}

impl RuntimeConfig {
    pub fn from_args() -> Self {
        Self::parse()
    }

    pub fn dev_bearer(&self) -> Option<&str> {
        non_empty(self.dev_bearer_token.as_deref())
    }

    pub fn allowed_origins(&self) -> Vec<String> {
        self.allowed_origins
            .as_deref()
            .unwrap_or_default()
            .split(',')
            .map(|origin| origin.trim().trim_end_matches('/'))
            .filter(|origin| !origin.is_empty())
            .map(str::to_owned)
            .collect()
    }

    /// Signs in through the same Cognito pool and public client the screen
    /// uses, so the demo session refreshes like any other login.
    pub fn demo_login(&self) -> Option<DemoLogin> {
        let username = non_empty(self.demo_login_username.as_deref())?;
        let password = self
            .demo_login_password
            .as_deref()
            .filter(|value| !value.is_empty())?;
        let tenant_id = non_empty(self.demo_tenant_id.as_deref())?;
        let auth = self.auth_config().ok()?;
        let endpoint = cognito_endpoint(&auth.issuer_url)?;
        let mut client_ids: Vec<&String> = auth.expected_client_ids.iter().collect();
        client_ids.sort();
        let client_id = client_ids.first().map(|id| id.to_string())?;
        Some(DemoLogin::new(
            endpoint,
            client_id,
            username.to_string(),
            password.to_string(),
            tenant_id.to_string(),
        ))
    }

    pub fn auth_config(&self) -> Result<AuthConfig, AuthConfigError> {
        let issuer_url = non_empty(self.oidc_issuer_url.as_deref())
            .or_else(|| non_empty(self.tachyon_auth_issuer_url.as_deref()))
            .ok_or(AuthConfigError::MissingIssuer)?
            .to_string();
        let expected_audience = non_empty(self.expected_audience.as_deref())
            .ok_or(AuthConfigError::MissingAudience)?
            .to_string();
        let expected_client_ids: HashSet<String> = self
            .expected_client_id
            .as_deref()
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .collect();
        Ok(AuthConfig {
            issuer_url,
            expected_audience,
            expected_client_ids,
        })
    }
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}
