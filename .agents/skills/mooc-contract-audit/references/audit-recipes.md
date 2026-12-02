# 核对命令

## HTTP 路由

```bash
# Express：路由注册面（白名单在同一个文件里）
rg -n "router\.(get|post|put|delete|patch)|\.use\(" server/src/routers -g '*.ts'
rg -n "startsWith" server/src/routers/index.ts        # 免鉴权白名单
rg -n "path:|'/api" server/src/routers/index.ts       # 挂载前缀

# Next API 路由 = 目录即路由；middleware 只覆盖 3 个 matcher
rg --files web/src/app/api -g 'route.ts'
rg -n "matcher" web/src/middleware.ts

# FastAPI
rg -n "@router\.(get|post|put|delete)|APIRouter\(" agents/router -g '*.py'
```

鉴权级判定顺序：白名单 `startsWith` → `permissionAuth` 硬编码清单 → JWT → agents 的 `X-User-Id + X-Internal-Secret`。

## Socket.IO / SSE

```bash
rg -n "emit\(|socket\.on\(" packages/live-service/src server/src/servers/websocket -g '*.ts'
rg -n "SSEType|yield" agents/services -g '*.py'      # 实际发射了哪些枚举
```

事件名一律按**精确字符串**比对，前后端不一致就是 bug，不要「顺手统一文档」。

## 包导出面

```bash
for p in packages/*/src/index.ts; do echo "--- $p"; cat "$p"; done
node -e "for(const p of ['db-shared','live-service','ai-ui']){const j=require('./packages/'+p+'/package.json');console.log(p, JSON.stringify(j.exports||j.main))}"
```

表格比对维度：导出符号名、类别（模型/类型/函数/常量）、来源文件。
`shared-types.md` 里的路径必须仓库根相对（例：`packages/db-shared/src/utils/logger/index.ts`）。

## 消费方反查

```bash
rg -n "from \"@mooc/|from '@mooc/" web console server -g '*.{ts,tsx}'
rg -n "@mooc/[a-z-]+/src/" web console server -g '*.{ts,tsx}'   # 深路径导入（违规点）
rg -n "transpilePackages" web/next.config.ts
```
