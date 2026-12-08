use yakusoku::{build_app, config::RuntimeConfig};

#[tokio::main]
async fn main() -> Result<(), lambda_http::Error> {
    tracing_subscriber::fmt()
        .with_env_filter("yakusoku=info,tower_http=info")
        .without_time()
        .init();
    let app = build_app(RuntimeConfig::from_args()).await?;
    lambda_http::run(app).await
}
