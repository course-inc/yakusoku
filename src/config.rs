use std::{collections::HashSet, net::SocketAddr, path::PathBuf};

use clap::Parser;

use crate::auth::{AuthConfig, AuthConfigError};

pub const DEFAULT_FIELD_API_URL: &str = "https://tachyon-field-api.txcloud.app";
/// Tachyon production platform. Tenants of the sandbox platform need
/// `YAKUSOKU_PLATFORM_ID` set to the sandbox platform id.
pub const DEFAULT_PLATFORM_ID: &str = "tn_01hjjn348rn3t49zz6hvmfq67p";

#[derive(Debug, Clone, Parser)]
#[command(name = "yakusoku", about = "TACHYON Field cancellation-fee collection app")]
pub struct RuntimeConfig {
    #[arg(long, env = "BIND_ADDR", default_value = "127.0.0.1:8080")]
    pub bind_addr: SocketAddr,

    /// TACHYON Field API base URL.
    #[arg(long, env = "TACHYON_FIELD_API_URL", default_value = DEFAULT_FIELD_API_URL)]
    pub field_api_url: String,

    /// Platform id sent as `x-platform-id` with every tenant-scoped Field call.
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
