---
name: yakusoku-field
description: "yakusoku の機能追加・修正・デプロイで必ず使う。業務データ（請求・キャンセル料・顧客など）は TACHYON Field API に置き、自前の DB や Stripe/SMS 連携を作らないこと、利用者の bearer をそのまま Field に渡すこと、配信は Tachyon Cloud Apps（tachyon.yaml + main push）で行うことを定める。Field の API を探す・呼ぶ・中継する、yakusoku-api に route を足す、デプロイやビルドを確認する、本番で動作確認する、いずれのときも読む。"
---

# yakusoku × Field × Cloud Apps

yakusoku は TACHYON Field の上に乗る薄いアプリです。**データと業務処理は Field、配信は Tachyon Cloud Apps。** この 2 つから外れる実装をしないでください。

## 1. データと処理は Field API に置く

- 請求書・キャンセル料・支払いリンク（Stripe）・SMS/メール送付・入金反映は Field が持つ。yakusoku に DB、Stripe secret、Twilio などを足さない。
- まず Field に目的の API があるか探す。見つからないときだけ、ユーザーに「Field 側に API を足すか」を確認する。yakusoku で代わりに作らない。
- 探し方（上から順に）
  1. TACHYON Field の MCP ツールがあれば `field_search_operations` → `field_describe_operation` で操作とスキーマを確認する
  2. ローカルの Field リポジトリ `~/git/tachyonfield` の `apps/api/tachyon-field.openapi.yaml`、または `git grep "<path>" origin/main -- apps/api/src`
  3. 参考実装 `~/git/courseboard`（`desktop/src/features/cancellation-fees/`、`src/field_proxy.rs`）
- キャンセル料は専用 API `/v1/cancellation-fees`（list / create / get / patch / `{id}/send|fulfill|void`）を使う。汎用の `/v1/invoices` は使わない。
- リクエスト本文は Field が `deny_unknown_fields` で検証する。余計なフィールドを送らない。作成・送付の `idempotencyKey` は小文字 UUID（`ui/src/fees/models.ts` の `newIdempotencyKey`）。

## 2. 認証は利用者の bearer をそのまま使う

- 画面は TACHYON の Cognito（public client `5oafg9ptonbjumdh1pc7khirp1`、user pool `ap-northeast-1_8Ga4bK5M4`）に `USER_PASSWORD_AUTH` でログインする。client secret は使わない・置かない。
- `yakusoku-api` は access token を OIDC/JWKS で検証してから（`src/auth.rs`）、**同じ bearer** を Field に渡す。サービスアカウントや固定 token で Field を呼ばない。権限判断は Field（`field:ListCancellationFees` / `field:ManageCancellationFees` など）に任せる。
- テナントは `x-operator-id`（選んだテナント ID）と `x-platform-id`（そのテナントの親）で渡す。親はテナントごとに違うので、`/v1/me` が Tachyon の `/v1/me` から引いて返す。固定すると、管理者でない利用者だけが全操作で 403 になる。
- Field 由来の 401 は `upstream_authentication_expired` として返し、画面は再ログインへ誘導する。403 は権限不足として表示する（ログアウトさせない）。

## 3. Field を新しく呼ぶときの手順

1. Field の API とスキーマを §1 の方法で確認する
2. `src/field.rs` の `is_allowed_route` に**そのパスとメソッドだけ**を足す（ワイルドカードで広げない）。同じファイルのテストに許可・拒否の両方を足す
3. 画面側は `ui/src/api.ts` の `fieldApiJson` 経由で呼ぶ（token 更新とテナントヘッダが付く）
4. `cargo test` と `npm --prefix ui test` / `npm --prefix ui run type-check` を通す

## 4. 配信は Tachyon Cloud Apps

詳しい CLI の使い方は `tachyon-cloud` skill を読む。このリポジトリ固有の値:

| 項目 | 値 |
| --- | --- |
| テナント | course 社 `tn_01m71hyn06c1mpz8y22ywn8qq3` |
| CLI プロファイル | `admin`（`--profile admin --tenant-id tn_01m71hyn06c1mpz8y22ywn8qq3`、または同名の環境変数） |
| 画面 | `yakusoku`（`app_01m9amkhx1v8ec6p975bdrgaq8`、Worker）→ https://yakusoku.txcloud.app |
| API | `yakusoku-api`（`app_01m9amkqm0qemqttzk28q51epd`、Lambda）→ https://yakusoku-api.txcloud.app |
| 環境 | sandbox（production の apply には変更承認トークンが要る） |

- **コードの反映:** `main` に push すると、`watchPaths` に当たったアプリだけ自動でビルドされる。直接 Lambda や Cloudflare を触らない。
- **設定の反映:** env var・アプリ構成は `tachyon.yaml` を直してから `tachyon manifest plan -f tachyon.yaml` → `tachyon manifest apply -f tachyon.yaml`（どちらも上のプロファイルとテナントで）。plan の結果を見てから apply する。
- **ビルド確認:** `tachyon compute builds list <app>`、`tachyon compute builds watch --build-id <bld_...>`。Lambda は build 成功のあと `tachyon compute deployments list <app>` が `active` になるまで待つ。
- **動作確認（デプロイ後に毎回）:**
  - `curl https://yakusoku-api.txcloud.app/healthz` → `ok`
  - `curl -o /dev/null -w '%{http_code}' https://yakusoku-api.txcloud.app/v1/me` → `401`（token なし）
  - 画面 https://yakusoku.txcloud.app が開き、ログイン画面が出る
- 画面の URL や API の URL を変えたら、`tachyon.yaml` の `VITE_API_BASE_URL` と `YAKUSOKU_ALLOWED_ORIGINS`（CORS）を両方直す。
- 画面は Worker Static Assets。`ui/wrangler.toml` の `not_found_handling = "single-page-application"` があるので、ルーティングは普通のパス（`/new`, `/fees/{id}`）を使う。`#/` のハッシュルートにしない。

## やらないこと

- yakusoku に DB・マイグレーションを足す
- Stripe / SMS / メール送信を yakusoku から直接行う
- Field 呼び出しに利用者以外の資格情報を使う、client secret を画面や repo に置く
- `/field-api/*` の中継を「全部通す」形に広げる
- Cloud Apps 以外の手段（手元から wrangler deploy、AWS コンソールで Lambda 更新など）でデプロイする
