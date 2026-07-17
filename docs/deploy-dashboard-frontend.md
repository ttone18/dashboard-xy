# 部署 E2B Dashboard 前端（fork 版）到新环境

在**已有 E2B 后端**（infra api + dashboard-api）的环境里，部署这个 fork 前端并接上去。
后端零改动，认证走「本地凭证登录 + 共享 HMAC 密钥签 JWT」。

> 前提：目标环境已经跑着 `infra api`（默认 :3000）和 `dashboard-api`（默认 :3010）。
> 如果后端还没搭，先部署后端（见文末「附录 A」），本文只覆盖前端。

---

## 0. 先填这张「环境变量表」

每换一个环境，只需要重新确定下面这几个值，其余步骤照抄。

| 名字 | 说明 | 怎么拿 | 示例 |
|---|---|---|---|
| `BACKEND_IP` | 后端所在 IP（**浏览器要能访问**，别用 127.0.0.1） | 问后端部署方 | `10.10.163.22` |
| `INFRA_PORT` | infra api 端口 | 通常 3000 | `3000` |
| `DASH_PORT` | dashboard-api 端口 | 通常 3010 | `3010` |
| `FRONT_PORT` | 前端要监听的端口（选一个空闲的） | `ss -ltn` 看 | `3051` |
| `HMAC_SECRET` | **必须与后端一致** | 见 §1 | `e2b-dev-jwt-secret-change-in-production` |
| `ADMIN_TOKEN` | **必须与后端一致** | 见 §1 | `dev-admin-token-change-in-production` |
| `E2B_DOMAIN` | sandbox 连接用的域名（不连 sandbox 可先占位） | 约定 | `<BACKEND_IP>.nip.io:3002` |
| `APP_DIR` | 前端代码目录 | clone 的位置 | `/mnt/nfs/prod/dashboard-yd` |
| `PGURL` | 后端 postgres 连接串 | 见 §1 | `postgresql://postgres:postgres@<BACKEND_IP>:5432/postgres?sslmode=disable` |

---

## 1. 确认后端 + 找到两个密钥

**① 验证后端在跑**（返回 200 / 401 才继续）：

```bash
curl -s -o /dev/null -w "infra -> %{http_code}\n" http://<BACKEND_IP>:<INFRA_PORT>/health   # 期望 200
curl -s -o /dev/null -w "dash  -> %{http_code}\n" http://<BACKEND_IP>:<DASH_PORT>/health    # 期望 200
curl -s -o /dev/null -w "teams -> %{http_code}\n" http://<BACKEND_IP>:<DASH_PORT>/teams     # 期望 401（证明是 dashboard-api）
```

**② 找 `HMAC_SECRET` 和 `ADMIN_TOKEN`**（必须是这套后端的真实值，**别跨环境抄**）：

```bash
# 从部署文件里找（dashboard-api 的 nomad job / env 文件）
grep -rn "AUTH_PROVIDER_CONFIG\|ADMIN_TOKEN" /mnt/nfs /root /opt 2>/dev/null | grep -i dashboard

# 命中后看这两行：
#   ADMIN_TOKEN          = "xxx"                                         → ADMIN_TOKEN
#   AUTH_PROVIDER_CONFIG = "{\"legacy\":{\"hmac\":{\"secrets\":[\"yyy\"]}}}"  → HMAC_SECRET 就是 yyy
```

> ⚠️ 顺便核对部署文件里的 `POSTGRES_CONNECTION_STRING` 指向的 IP == `BACKEND_IP`，
> 确保拿的是**同一套环境**的密钥（NFS 上常有多套 prod/dev job 文件，极易拿错）。

**③ 验证 HMAC_SECRET 真的对**（可选但强烈建议）：

```bash
export USER_ID="<任意一个真实后端用户UUID>"; SECRET="<HMAC_SECRET>"
TOKEN=$(python3 - "$USER_ID" "$SECRET" <<'EOF'
import hmac,hashlib,base64,json,time,sys
b64=lambda d:base64.urlsafe_b64encode(d).rstrip(b'=')
s=sys.argv[2].encode(); h=b64(json.dumps({"alg":"HS256","typ":"JWT"}).encode()); now=int(time.time())
p=b64(json.dumps({"sub":sys.argv[1],"iat":now,"exp":now+3600}).encode())
print((h+b"."+p+b"."+b64(hmac.new(s,h+b"."+p,hashlib.sha256).digest())).decode())
EOF
)
curl -s http://<BACKEND_IP>:<DASH_PORT>/teams -H "Authorization: Bearer $TOKEN" | head
# 返回 team 数据（非 401）→ secret 正确
```

---

## 2. 环境准备（两个必查的坑）

```bash
# ① bun
curl -fsSL https://bun.sh/install | bash
export PATH="$HOME/.bun/bin:$PATH"
bun --version

# ② node 必须 >= 20.9  ——「next build」用的是 node 不是 bun，系统自带的 18 会失败！
node -v
#   低于 20 用 nvm：
#   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
#   nvm install 22 && nvm use 22
#   之后确保新 node 在 PATH 最前：
#   export PATH="$HOME/.nvm/versions/node/$(nvm current)/bin:$PATH"
```

---

## 3. 代码 + 依赖

```bash
cd <APP_DIR>                 # 已 clone 的 poor-otter 分支目录
# 若还没 clone： git clone -b poor-otter <仓库地址> <APP_DIR> && cd <APP_DIR>
export BUN_CONFIG_REGISTRY=https://registry.npmmirror.com   # 国内加速，非国内可省
bun install
```

---

## 4. 写 `.env`

```bash
cd <APP_DIR>
cat > .env <<EOF
# --- build 期烤进包（浏览器里执行，必须用 BACKEND_IP，不能 127.0.0.1）---
NEXT_PUBLIC_INFRA_API_URL=http://<BACKEND_IP>:<INFRA_PORT>
NEXT_PUBLIC_DASHBOARD_API_URL=http://<BACKEND_IP>:<DASH_PORT>
NEXT_PUBLIC_E2B_DOMAIN=<E2B_DOMAIN>

# --- 运行期读 ---
AUTH_SECRET=$(openssl rand -hex 32)          # 前端 session 加密，随机生成、一旦定就别改
AUTH_BACKEND_JWT_SECRET=<HMAC_SECRET>        # 必须与后端一致
DASHBOARD_API_ADMIN_TOKEN=<ADMIN_TOKEN>      # 必须与后端一致
LOCAL_CREDENTIALS_FILE=<APP_DIR>/credentials.json
AUTH_TRUST_HOST=1
PORT=<FRONT_PORT>
EOF
chmod 600 .env
```

**关键区分：**
- `NEXT_PUBLIC_*` 在 **build 时**被编进产物（改了要重新 build 才生效）；
- `AUTH_*` / `DASHBOARD_API_ADMIN_TOKEN` 是 **运行时**读（改了 restart 即可）；
- `.env` 里的 `PORT` **对 `next start` 的监听端口不生效**（见 §6），要用 `-p` 或 systemd 的真实环境变量。

---

## 5. 建登录账号（多租户隔离靠这步）

隔离模型：`credentials.json` 管「谁能登录」，后端 `users_teams` 管「登录后能看哪些 team」。

```bash
export PGURL="postgresql://postgres:postgres@<BACKEND_IP>:5432/postgres?sslmode=disable"

# ① 看有哪些 team，挑一个 team_id
psql "$PGURL" -P pager=off -c "SELECT id, name FROM teams ORDER BY name;"

# ② 建用户，拿到干净的 UUID（注意：必须用正则抠，否则会混进 "INSERT 0 1"）
NEW_UID=$(psql "$PGURL" -t -A -c "INSERT INTO users (id) VALUES (gen_random_uuid()) RETURNING id;" \
  | grep -oiE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
echo "NEW_UID=$NEW_UID"

# ③ 绑 team（把 <TEAM_ID> 换成 ① 里选的）
psql "$PGURL" -c "INSERT INTO users_teams (user_id, team_id, is_default) VALUES ('$NEW_UID','<TEAM_ID>', true) ON CONFLICT (team_id,user_id) DO NOTHING;"
psql "$PGURL" -P pager=off -c "SELECT user_id,team_id,is_default FROM users_teams WHERE user_id='$NEW_UID';"  # 必须有行

# ④ 生成凭证写进文件（邮箱必须是邮箱格式）
echo '{"users":[]}' > <APP_DIR>/credentials.json
ENTRY=$(bun scripts/make-credential.mjs you@e2b.local "$NEW_UID" 'YourPass123!')
python3 - "$ENTRY" <<'PYEOF'
import json,sys
e=json.loads(sys.argv[1]); p="<APP_DIR>/credentials.json"
d=json.load(open(p)); d["users"]=[u for u in d["users"] if u["email"]!=e["email"]]+[e]
json.dump(d,open(p,"w"),indent=2); print("accounts:",[u["email"] for u in d["users"]])
PYEOF
chmod 600 <APP_DIR>/credentials.json
```

> 加更多账号：重复 ②③④。让一个账号看多个 team：在 `users_teams` 给同一 `user_id` 绑多行。

---

## 6. build + 启动

```bash
cd <APP_DIR>
export PATH="$HOME/.nvm/versions/node/$(nvm current)/bin:$HOME/.bun/bin:$PATH"   # 确保 node>=20 在前
node -v                       # 再确认一次 >= 20
bun run build                 # 读 .env，校验必填项
bunx next start -p <FRONT_PORT>   # ★ 端口必须用 -p，别指望 .env 里的 PORT
```

看到 `✓ Ready ... Network: http://<BACKEND_IP>:<FRONT_PORT>` 即成功（前台常驻，不会返回命令行，这是正常的）。
浏览器开 `http://<BACKEND_IP>:<FRONT_PORT>`，用 §5 建的账号登录。

**验证：**
- ✅ 能登进去 + 看到 sandbox/team 数据 → 完成
- ⚠️ 能登录但无数据/转圈/401 → `users_teams` 没绑对，或 `HMAC_SECRET` 不一致
- ❌ 登录报错 → `.env` 没被读到 / `AUTH_SECRET` 缺失

---

## 7. 做成 systemd 常驻服务

验证通过后，别再前台跑。

```bash
cat > /etc/systemd/system/e2b-dashboard.service <<'EOF'
[Unit]
Description=E2B Dashboard frontend
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=<APP_DIR>
EnvironmentFile=<APP_DIR>/.env
Environment=PATH=/root/.nvm/versions/node/v22.22.2/bin:/root/.bun/bin:/usr/local/bin:/usr/bin:/bin
Environment=PORT=<FRONT_PORT>
ExecStart=/root/.bun/bin/bunx next start -p <FRONT_PORT>
Restart=on-failure
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now e2b-dashboard
systemctl status e2b-dashboard --no-pager
journalctl -u e2b-dashboard -f
```

> `PATH` 里的 node 版本按目标机实际改（`ls ~/.nvm/versions/node`）。

---

## 8. 日常运维

| 场景 | 操作 |
|---|---|
| 改密钥 / 凭证 / 运行期 env | 编辑 `.env` 或 `credentials.json` → `systemctl restart e2b-dashboard` |
| 改 `NEXT_PUBLIC_*`（API 地址等） | 改 `.env` → **必须 `bun run build`** → restart |
| 拉新代码 | `git pull && bun install && bun run build` → restart |
| 加账号 / 加租户 | §5 的 ②③④ → restart |
| 看日志 | `journalctl -u e2b-dashboard -f` |

---

## 9. 踩坑速查

| 现象 | 原因 | 解决 |
|---|---|---|
| `next build` 报 `Node.js version ">=20.9.0" is required` | 用了系统 node 18 | nvm 装 20/22，放 PATH 最前 |
| `EADDRINUSE :::3000` | `next start` 没读 `.env` 的 PORT，退回 3000 | 用 `bunx next start -p <FRONT_PORT>` |
| 登录后一直 401 / 无数据 | `HMAC_SECRET` 与后端不一致，或 `users_teams` 没绑 | 核对密钥（§1③）、补绑 team |
| `invalid input syntax for uuid: "...INSERT01"` | `RETURNING id` 混进了命令状态行 | 用正则抠 UUID（§5②） |
| 浏览器请求打到 `127.0.0.1` 失败 | `NEXT_PUBLIC_*` 用了 127.0.0.1 | 改成浏览器可达的 `BACKEND_IP`，重新 build |
| `bun install` 慢 / 失败 | 国内网络 | `export BUN_CONFIG_REGISTRY=https://registry.npmmirror.com` |
| 重启后所有人被登出 | `AUTH_SECRET` 每次随机 | 固定 `AUTH_SECRET`（写死在 `.env`） |

---

## 附录 A：后端还没搭时（部署 dashboard-api）

前端依赖 dashboard-api 提供带 `slug` 的 team 接口（`GET /teams`、`GET /teams/resolve`）。
用 nomad job 部署（env 复用同环境 api 的 DB/Redis/密钥，静态端口 3010）：

```hcl
job "dashboard-api" {
  datacenters = ["*"]
  node_pool   = "api"
  group "dashboard-api-service" {
    count = 1
    network { port "api" { static = 3010 } }
    task "start" {
      driver = "docker"
      resources { memory = 512  cpu = 1000 }
      env {
        NODE_ID                      = "${node.unique.id}"
        PORT                         = "${NOMAD_PORT_api}"
        POSTGRES_CONNECTION_STRING   = "postgresql://postgres:postgres@<BACKEND_IP>:5432/postgres?sslmode=disable"
        CLICKHOUSE_CONNECTION_STRING = "clickhouse://default:@<BACKEND_IP>:9000/prod_e2b_clickhouse"
        REDIS_URL                    = "<BACKEND_IP>:6379"
        ADMIN_TOKEN                  = "<ADMIN_TOKEN>"
        AUTH_PROVIDER_CONFIG         = "{\"legacy\":{\"hmac\":{\"secrets\":[\"<HMAC_SECRET>\"]}}}"
        GIN_MODE                     = "release"
      }
      config {
        network_mode = "host"
        image        = "<你的镜像仓库>/e2b/dashboard-api:<版本, 如 2026.22>"
        ports        = ["api"]
      }
    }
  }
}
```

```bash
nomad job run dashboard-api.hcl
nomad job status dashboard-api
```

---

## 附录 B：安全整改（生产必做）

- 轮换弱密钥：`HMAC_SECRET`（后端 + 前端 `AUTH_BACKEND_JWT_SECRET` 同步改）、`ADMIN_TOKEN`。
- Postgres 弱口令 `postgres:postgres`、登录弱口令。
- `credentials.json` / `.env` 权限 `chmod 600`。
- 前端裸 `http` + IP+端口：加反向代理（nginx/Caddy）做 HTTPS + 域名。
- 面板本身无访问控制，**勿暴露公网**。
