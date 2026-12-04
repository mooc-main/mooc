import { resolve } from 'path';
import copy from 'rollup-plugin-copy';
import nodeExternals from 'rollup-plugin-node-externals';
import { defineConfig, loadEnv } from 'vite';

/**
 * live-ingest 的键按前缀整批内联，dist 才读得到（其余 process.env.X 未进 define 的会被
 * rollup 换成空对象 define_process_env_default，产物里恒为 undefined）。
 * 新增键只需写进 env 文件 + config.ts 的静态快照，不必再改本文件。见 docs/notes/0005 后果 1。
 */
const INGEST_ENV_PREFIX = 'LIVE_INGEST_';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const define: Record<string, string> = {
    'process.env.PORT': JSON.stringify(env.PORT),
    'process.env.WEBRTC_TRANSPORT_IP': JSON.stringify(env.WEBRTC_TRANSPORT_IP),
    'process.env.MONGO_URI': JSON.stringify(env.MONGO_URI),
    'process.env.QINNIU_ASSESSKEY': JSON.stringify(env.QINNIU_ASSESSKEY),
    'process.env.QINNIU_SECRETKEY': JSON.stringify(env.QINNIU_SECRETKEY),
    'process.env.QINIU_URL': JSON.stringify(env.QINIU_URL),
  };
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(INGEST_ENV_PREFIX)) {
      define[`process.env.${key}`] = JSON.stringify(value);
    }
  }
  return {
    plugins: [
      nodeExternals(),
      (copy as any)({
        targets: [
          { src: 'src/middleware/jwt/pem', dest: 'dist/middleware/jwt' }
        ],
        hook: 'writeBundle'
      })
    ],
    build: {
      target: 'node16',
      outDir: 'dist',
      minify: false,
      rollupOptions: {
        input: './src/server.ts',
        output: {
          entryFileNames: '[name].mjs',
          preserveModules: true,
          preserveModulesRoot: 'src',
        },
        preserveEntrySignatures: 'strict',
        external: [
          'mongoose',
          'winston',
          'redis',
          'jsonwebtoken',
          'http-errors',
          'express',
          'cookie-parser',
          'socket.io',
        ],
      },
    },
    define,
    resolve: {
      extensions: ['.ts', '.js'],
      alias: {
        "@": resolve(__dirname, './src'),
        "@mooc/db-shared": resolve(__dirname, '../packages/db-shared/src'),
      }
    }
  }
})