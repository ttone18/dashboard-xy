# 自托管 Dashboard 修复记录（fix log）

> 环境:自托管 E2B,后端 `10.10.163.22`(infra api :3000 / dashboard-api :3010 / postgres :5432),
> 前端 fork 跑在 `qb-ctc-zsy-sandbox-cpu004` 的 systemd 服务 `e2b-dashboard`(:3051)。
> `PGURL="postgresql://postgres:postgres@10.10.163.22:5432/postgres?sslmode=disable"`

## 核心根因（先看这个）

**这套 DB 的 schema 落后于 dashboard-api `2026.22` 期望的版本**——建库的 infra 版本偏老 / dashboard 迁移没跑全,导致多张表**缺列**。表现为:每调一个接口,dashboard-api 用 sqlc 生成的 SQL 里 `SELECT` 了 DB 里不存在的列 → postgres 报 `column does not exist` → 接口 500。

- **治标**(目前做法):按报错逐列 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`。能用,但补出来的 schema 和官方不完全一致,接 CLI 登录 / 跑真迁移时可能冲突。
- **根治**(建议后端 owner 做):① 跑齐 2026.22 对应的全部 migration 对齐 schema;或 ② 降级 dashboard-api 到与当前 DB schema 匹配的版本。动生产库前先 `pg_dump` 备份。

## 定位方法（复用这套流程）

1. 前端报错 → 看 next-server 日志:`journalctl -u e2b-dashboard -f`(找 `trpc:...` 的 500)
2. 拿到走的后端接口 → 看 dashboard-api 真实错误:
   `docker logs --tail 60 $(docker ps --format '{{.ID}} {{.Image}}'|grep -i dashboard-api|awk '{print $1}')`
   （注:容器名是 `start-...`,要按**镜像名** grep 取 ID）
3. 详细错误不进 stdout（走 OTel）时 → 读源码定位查询,手动跑该 SQL 复现:
   - handler: `infra/packages/dashboard-api/internal/handlers/`
   - sqlc 查询: `infra/packages/db/pkg/{dashboard,auth,supabase}/queries/`
4. 缺列就 `ALTER ... ADD COLUMN IF NOT EXISTS`;schema 改动**即时生效,不用重启容器**。
5. 用 HMAC token 直接打接口复现（绕过前端):
   ```bash
   export USER_ID="<真实用户UUID>"; SECRET="e2b-dev-jwt-secret-change-in-production"
   TOKEN=$(python3 - "$USER_ID" "$SECRET" <<'EOF'
   import hmac,hashlib,base64,json,time,sys
   b64=lambda d:base64.urlsafe_b64encode(d).rstrip(b'=')
   s=sys.argv[2].encode(); h=b64(json.dumps({"alg":"HS256","typ":"JWT"}).encode()); now=int(time.time())
   p=b64(json.dumps({"sub":sys.argv[1],"iat":now,"exp":now+3600}).encode())
   print((h+b"."+p+b"."+b64(hmac.new(s,h+b"."+p,hashlib.sha256).digest())).decode())
   EOF
   )
   ```
   （token 有效期 1 小时,过期重签）

---

## 已修复的问题

### #1 看 team 列表 500 —— `teams` 缺 `profile_picture_url`
- **接口**: `GET /teams`(登录后解析用户团队,查询 `GetDashboardTeamsWithUsersTeamsWithTier`）
- **现象**: 登录后 "no personal team for user, signing out",被踢回登录页
- **根因**: 查询 `SELECT t.profile_picture_url`,但 `teams` 表无此列
- **修复**:
  ```sql
  ALTER TABLE teams ADD COLUMN IF NOT EXISTS profile_picture_url text;
  ```
- **来源**: dashboard 迁移 `20260316130000_..._team_profile_picture.sql`（未跑）
- **状态**: ✅ 已修,`/teams` 返回 200

### #2 建 team 500 —— 用户不在 `auth.users` + `auth.users` 缺列
- **接口**: `POST /teams`（handler `PostTeams` → `createTeam` → 第一步 `GetAuthUserByID` 读 `auth.users`)
- **现象**: UI 建 team 报 "Failed to create team",后端 500
- **根因**（两层）:
  1. 用户只建在 `public.users`,不在 `auth.users` → `GetAuthUserByID` 查不到
  2. 补进 `auth.users` 后,该表缺 `created_at` 等列,而 `GetAuthUserByID` 会 `SELECT created_at`（无 COALESCE)→ column does not exist
- **修复**:
  ```sql
  -- 2.1 用户补进 auth.users
  INSERT INTO auth.users (id, email)
  VALUES ('<用户UUID>','<email>') ON CONFLICT (id) DO NOTHING;

  -- 2.2 auth.users 补齐 dashboard-api 期望的列
  ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS created_at         timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS raw_app_meta_data  jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS instance_id        uuid,
  ADD COLUMN IF NOT EXISTS aud                text,
  ADD COLUMN IF NOT EXISTS role               text,
  ADD COLUMN IF NOT EXISTS updated_at         timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_sign_in_at    timestamptz,
  ADD COLUMN IF NOT EXISTS phone              text,
  ADD COLUMN IF NOT EXISTS confirmed_at       timestamptz,
  ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  ```
- **`GetAuthUserByID` 实际只需**: `id, email, created_at, raw_app_meta_data, raw_user_meta_data`
- **状态**: ✅ 已修,建 team 可用
- **⚠️ 建账号流程要同步更新**: 新用户必须**同时**建 `auth.users` + `public.users` + `users_teams` 绑定,否则又卡建 team。见「建账号正确步骤」。

---

## 建账号正确步骤（更新版,替代旧文档 §2.3）

```bash
export PGURL="postgresql://postgres:postgres@10.10.163.22:5432/postgres?sslmode=disable"
EMAIL="you@e2b.local"; PASS='YourPass123!'

# ① 建 auth.users（建 team 等写操作依赖它）
UID=$(psql "$PGURL" -t -A -c "INSERT INTO auth.users (id,email) VALUES (gen_random_uuid(),'$EMAIL') RETURNING id;" \
  | grep -oiE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
echo "UID=$UID"

# ② 绑 team（team_id 换成目标)
psql "$PGURL" -c "INSERT INTO users_teams (user_id,team_id,is_default) VALUES ('$UID','<TEAM_ID>',true) ON CONFLICT (team_id,user_id) DO NOTHING;"
# 注:public.users 由后端 UpsertPublicUser 首次登录/建 team 时自动补,一般不用手插

# ③ 生成登录凭证
ENTRY=$(bun scripts/make-credential.mjs "$EMAIL" "$UID" "$PASS")
# ...写进 credentials.json（见部署文档）
```

---

## 待测 / 待修（逐步补充）

| # | 功能 | 接口 | 现象 | 判断 | 状态 |
|---|---|---|---|---|---|
| #3 | 看成员 | `GET /teams/{id}/members` | 500 "Failed to get team member profiles" | 疑似缺列 or 依赖 auth provider profile | 🔲 待查 |
| #4 | 连 sandbox / terminal / filesystem | sandbox proxy | 未测 | `clusters.sandbox_proxy_domain` 拼错 `.nip.ip`（应 `.nip.io`）+ `NEXT_PUBLIC_E2B_DOMAIN` | 🔲 待修 |
| #5 | sandbox events tab | `/sandboxes/{id}/events` | 404 | dashboard-api 2026.22 无此接口 | ❌ 版本所限 |
| #6 | 计费 billing | — | — | 未部署 Stripe/billing-api | ❌ 不适用 |

### 已知数据错误
- `clusters.sandbox_proxy_domain = 10.10.163.22.nip.ip:3002` → 应为 `.nip.io`。修:
  ```sql
  UPDATE clusters SET sandbox_proxy_domain='10.10.163.22.nip.io:3002'
  WHERE id='00000000-0000-0000-0000-000000000000';
  ```
  （注意 infra 重启可能用配置覆盖,需一并改配置源头 `grep -rn "nip.ip" /mnt/nfs/prod`)

---

## 补过的列汇总（对齐时核对用）

| 表 | 补的列 |
|---|---|
| `teams` | `profile_picture_url` |
| `auth.users` | `created_at, raw_app_meta_data, raw_user_meta_data, instance_id, aud, role, updated_at, last_sign_in_at, phone, confirmed_at, email_confirmed_at` |

> 交给后端 owner 跑正式 migration 对齐时,用这张表核对手补的列有没有和迁移冲突（类型/约束是否一致）。
