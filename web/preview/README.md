# VibeAPI 本地预览

从 `web/` 启动。评审和 Mock 控件来自 GitHub 私有仓库 `OrdoEden/PreviewKit` 的 `v1.0.1`，由 `preview/bun.lock` 锁定提交。首次安装预览依赖需有该仓库的 GitHub SSH 读取权限，无需单独克隆。常规开发、正式构建和调试包只安装主项目依赖。

```sh
bun install --frozen-lockfile
(cd preview && bun install --frozen-lockfile --omit=peer --ignore-scripts)
bun run rsbuild dev --config rsbuild.preview.config.ts --no-env
```

服务默认仅监听 `127.0.0.1:4173`。端口被占用时用 `--port <空闲端口>`。如需在后台运行：

```sh
nohup node ./node_modules/@rsbuild/core/bin/rsbuild.js dev \
  --config rsbuild.preview.config.ts --no-env \
  </dev/null >/tmp/vibeapi-preview.log 2>&1 &
preview_pid=$!
echo "$preview_pid"
# 结束预览时执行 kill "$preview_pid"
```

顶部的「评审」用于选中页面元素和记录意见。点击「暂停拾取」或按 Esc 可以在评审面板打开时继续操作页面。点击 **Mock** 可展开延迟、503、重置和角色选项。默认角色为超级管理员兼客服，可访问 `/tickets`、`/support` 和 `/support-settings`。切换成普通用户会重新加载页面，从客服或设置页切换时进入 `/tickets`。重新加载会重新生成工单、消息和设置，角色在当前标签页内保留。

客服可从 `/support?id=1048` 查看带附件、自动翻译、AI 回复和内部备注的工单。在收件箱选择「所有会话」可查看 AI 会话。设置页的连接测试和通知测试使用本地模拟结果。首页和工单使用浏览器内的 Mock。未覆盖的同源 API 返回 404，直接用 curl 请求相应 API 无法取得 Mock 数据。

预览配置使用已签入的路由树。如有路由增删，预览需要当前工作树里已有对应的路由树。

```sh
./node_modules/.bin/tsgo -p preview/tsconfig.json
node --test preview/__tests__/source-loader.test.mjs
```
