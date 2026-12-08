# AGENTS.md

yakusoku は TACHYON Field の上に乗る薄いアプリです。作業の前に必ず次の 2 つの skill を読んでください。

- `.claude/skills/yakusoku-field/SKILL.md` — Field API の使い方、認証、このリポジトリのデプロイ先と確認手順
- `.claude/skills/tachyon-cloud/SKILL.md` — Tachyon Cloud Apps と `tachyon` CLI の一般的な使い方

## 守ること

1. **データと業務処理は Field API に置く。** 請求・キャンセル料・支払い・SMS/メールは Field の API を使う。yakusoku に DB や Stripe/SMS 連携を作らない。Field に API が無ければ、作る前にユーザーに確認する。
2. **Field には利用者の bearer をそのまま渡す。** サービス用 token や client secret を使わない・置かない。
3. **配信は Tachyon Cloud Apps だけ。** コードは `main` への push、設定は `tachyon.yaml` → `tachyon manifest plan` → `apply`。デプロイ後は `/healthz` と画面を確認する。

## コマンド

```bash
cargo test
```

```bash
npm --prefix ui test && npm --prefix ui run type-check
```
