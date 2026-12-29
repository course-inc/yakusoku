# yakusoku

TACHYON Field のキャンセル料徴収を、TACHYON のアカウントで使うための小さなアプリです。
[courseboard](https://github.com/quantum-box/courseboard) のキャンセル料機能と認証を、
ゴルフ固有の部分を外して切り出しました。

- 画面: https://yakusoku.txcloud.app
- API: https://yakusoku-api.txcloud.app

データと業務処理（請求・支払いリンク・SMS/メール・入金反映）はすべて TACHYON Field が持ち、
yakusoku は DB を持ちません。配信は Tachyon Cloud Apps です。

## 構成

| 場所 | 内容 |
| --- | --- |
| `src/` | Rust + axum の API。認証、`/v1/me`、Field キャンセル料 API への中継 |
| `bin/lambda.rs` | API を Lambda で動かす入口 |
| `ui/` | React + Vite の画面。ログイン、テナント選択、キャンセル料の一覧・作成・詳細 |
| `tachyon.yaml` | Tachyon Cloud Apps の manifest（画面と API の 2 アプリ） |
| `AGENTS.md`, `.claude/skills/` | コーディングエージェント向けのルールと skill |

画面のパス: 一覧 `/`、新規作成 `/new`、詳細 `/fees/{id}`、支払いページのロゴ `/payment-page`、月次実績 `/results`、週次メール `/weekly-email`、デモの入口 `/demo`。

### 認証

1. 画面は Cognito public client（client secret なし）で `USER_PASSWORD_AUTH` を開始します。
   追加の本人確認が必要なときは、認証アプリ・SMS・メールの確認コードを `RespondToAuthChallenge` で送ります。
   確認中のセッションは画面のメモリ内だけに保持します。ログインが完了してから access token を保存し、
   期限が近づくと refresh token で更新します。
2. API は `OIDC_ISSUER_URL` の discovery と JWKS で access token を検証します
   （`src/auth.rs`、courseboard と同じ実装）。署名・`iss`・`aud`/`client_id`・`exp`・`nbf`・`iat`
   を確認し、Cognito の ID token は拒否します。
3. 検証を通った bearer をそのまま Field に渡します。権限判断は Field 側
   （`field:ListCancellationFees` / `field:ManageCancellationFees`）で行うため、
   yakusoku はサービス用の token を持ちません。

### キャンセル料

Field の専用 API `/v1/cancellation-fees` を使います。請求書の作成、Stripe の支払いリンク発行、
SMS・メール送付、入金の反映はすべて Field が行います。

| 画面の操作 | Field API |
| --- | --- |
| 一覧（状態で絞り込み） | `GET /v1/cancellation-fees` |
| 新規作成（SMS / メールで支払いリンクを送付） | `POST /v1/cancellation-fees` |
| 詳細 | `GET /v1/cancellation-fees/{id}` |
| SMS / メールを再送 | `POST /v1/cancellation-fees/{id}/send` |
| 支払い済みにする（現金・振込） | `POST /v1/cancellation-fees/{id}/fulfill` |
| 取り消す | `POST /v1/cancellation-fees/{id}/void` |
| 月次実績（送った月ごとの請求額と回収額） | `GET /v1/cancellation-fees/summary` |
| 週次メールの設定を見る・保存する（送るのは Field） | `GET` / `PUT /v1/cancellation-fees/digest-settings` |

API の `/field-api/*` はこれらのパスだけを中継し、それ以外（`/v1/invoices` など）は 404 を返します。
作成時の `idempotencyKey` はフォームごとに 1 つなので、応答が返らず押し直しても二重請求になりません。

## デモ（ログインなし）

https://yakusoku.txcloud.app/demo を開くと、ログインせずにデモ用のゴルフ場で一連の流れを試せます。
ログイン画面の「ログインせずにデモを見る」からも入れます。

### デモ用テナントにつながるデモ

Field の公開デモと同じしくみです。`POST /v1/public/demo/login` が、デモ用アカウントで Cognito にログインして session を画面に返します（パスワードは API だけが持ち、画面には出ません）。以降は普通のログインと同じで、Field が権限を判断します。

- つながる先は Field の本番の「CourseBoard キャンセル料デモ」（`tn_01m65afarh1y4j44bz8vrp80hq`、`YAKUSOKU_DEMO_TENANT_ID`）だけです。デモ用アカウントがこのテナント以外にも入っていると、API はログインを断ります（503）。
- アカウントは yakusoku-api の secret `YAKUSOKU_DEMO_LOGIN_USERNAME` / `YAKUSOKU_DEMO_LOGIN_PASSWORD` に入れます（`tachyon compute env set app_01m9amkqm0qemqttzk28q51epd KEY=... --target production --secret KEY`）。どちらかが無いあいだは、下のブラウザの中だけのデモになります。
- 送り先は Field 側で絞っています（`FIELD_DEMO_TENANT_IDS`）。SMS は本当に届き、デモ用テナント全体で 1 日 20 件まで・同じ番号へは 1 日 1 件まで。メールは `example.com` などのテスト用アドレスだけ受け付け、実際には送りません。
- 支払いは Stripe のテスト用カードで試せます。
- ログインは API の 1 プロセスあたり 1 分 30 回まで。

### ブラウザの中だけのデモ

デモ用アカウントが用意されていないときはこちらになります。

- 請求作成 → SMS/メールの案内 → 支払いページで支払う → 一覧・詳細が入金ずみになる → 月次実績・週次メール、まで同じ画面で動きます。
- Field には一切つながりません。`ui/src/demo/field.ts` がブラウザの中で `/v1/cancellation-fees` などに Field と同じ形で答え、データはそのブラウザの localStorage にだけ残ります。
- SMS・メールは送らず、画面上部の「送ったSMS・メール」（`/demo/outbox`）に本文を残します。今週の週次メールの見本もここに出ます。
- 支払いリンクは Stripe ではなくデモの支払いページ（`/demo/pay/{id}`）です。ボタンでカードなしに入金ずみになります。
- 見本データは約 5 か月分（入金ずみ・送付ずみ・期限すぎ・取り消し・送れなかった）。「最初の状態に戻す」でいつでも戻せます。
- 見本の宛先は `@example.com` と `090-0000-01xx` の架空のものだけです。

## ローカルで動かす

1. 設定ファイルを作る

   ```bash
   cp .env.example .env
   ```

   ```bash
   cp ui/.env.example ui/.env.local
   ```

   例ファイルには本番と同じ Cognito user pool と public client id（courseboard と共用）が
   入っているので、そのままでログインできます。

2. API を起動する（:8080）

   ```bash
   cargo run
   ```

3. 画面を起動する（:5173、`/v1` と `/field-api` は :8080 に転送されます）

   ```bash
   npm --prefix ui install && npm --prefix ui run dev
   ```

4. http://localhost:5173 を開き、TACHYON のアカウントでログインする

### 本番相当の配信

`npm --prefix ui run build` で `ui/dist` を作ると、API が `/` で画面も配信します。

### テスト

```bash
cargo test
```

```bash
npm --prefix ui test
```

## デプロイ（Tachyon Cloud Apps）

`tachyon.yaml` で course 社テナント（`tn_01m71hyn06c1mpz8y22ywn8qq3`）の sandbox 環境に
2 つのアプリを置いています。

| アプリ | 種類 | App ID | URL |
| --- | --- | --- | --- |
| `yakusoku` | Cloudflare Worker（画面） | `app_01m9amkhx1v8ec6p975bdrgaq8` | https://yakusoku.txcloud.app |
| `yakusoku-api` | Lambda（API） | `app_01m9amkqm0qemqttzk28q51epd` | https://yakusoku-api.txcloud.app |

- **コードの反映:** main に push すると、変更があった方のアプリだけが自動で再ビルドされます。
- **設定（env var・アプリ構成）の反映:** `tachyon.yaml` を直してから、plan で差分を見て apply します。

  ```bash
  tachyon manifest plan -f tachyon.yaml --profile admin --tenant-id tn_01m71hyn06c1mpz8y22ywn8qq3
  ```

  ```bash
  tachyon manifest apply -f tachyon.yaml --profile admin --tenant-id tn_01m71hyn06c1mpz8y22ywn8qq3
  ```

- **ビルドの確認:**

  ```bash
  tachyon compute builds list yakusoku-api --profile admin --tenant-id tn_01m71hyn06c1mpz8y22ywn8qq3
  ```

- **デプロイ後の確認:** `https://yakusoku-api.txcloud.app/healthz` が `ok`、token なしの `/v1/me` が 401、
  画面にログイン画面が出ること。

画面や API の URL を変えるときは、`tachyon.yaml` の `VITE_API_BASE_URL` と
`YAKUSOKU_ALLOWED_ORIGINS`（CORS）を両方直してください。

## コーディングエージェント向け

`CLAUDE.md` / `AGENTS.md` が作業前に次の skill を読むよう指示しています。

- `.claude/skills/yakusoku-field` — Field API を使う前提、探し方、認証、デプロイ先と確認手順
- `.claude/skills/tachyon-cloud` — Tachyon 公式の Cloud Apps / `tachyon` CLI の skill（`tachyon skills install` で更新）
