import { resolve } from 'path';
import copy from 'rollup-plugin-copy';
import nodeExternals from 'rollup-plugin-node-externals';
import { defineConfig, loadEnv } from 'vite';
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');

  // Vite/Rollup 只替换 define 里显式声明的 process.env 键，未声明的会退化成空对象下标访问，
  // 因此 dist 里能读到 LIVE_INGEST_* 需要两个条件同时成立：
  //   1) config.ts 用静态写法 process.env.LIVE_INGEST_XXX（见该文件注释）；
  //   2) 这些键出现在下面的 define 列表里。
  // 只对「env 文件里确实出现过」的键做内联，缺键的保留运行时读取，仍可用进程环境变量兜底。
  const liveIngestEnvKeys = [
    'LIVE_INGEST_ENABLED',
    'LIVE_INGEST_ROOM_ID',
    'LIVE_INGEST_SOURCE',
    'LIVE_INGEST_VIDEO_TYPE',
    'LIVE_INGEST_AUDIO_TYPE',
    'LIVE_INGEST_INTERVAL_MS',
    'LIVE_INGEST_LOOP',
    'LIVE_INGEST_ONLINE_LOOP',
    'LIVE_INGEST_PUSH_AUDIO',
    'LIVE_INGEST_DEFER_TO_REAL',
    'LIVE_INGEST_MAX_BITRATE',
    'LIVE_INGEST_CONNECT_TIMEOUT_MS',
    'LIVE_INGEST_FFMPEG',
  ]

  const defineLiveIngestEnv = Object.fromEntries(
    liveIngestEnvKeys
      .filter((key) => typeof env[key] === 'string')
      .map((key) => [`process.env.${key}`, JSON.stringify(env[key])])
  )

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
    define: {
      'process.env.PORT': JSON.stringify(env.PORT),
      'process.env.WEBRTC_TRANSPORT_IP': JSON.stringify(env.WEBRTC_TRANSPORT_IP),
      'process.env.MONGO_URI': JSON.stringify(env.MONGO_URI),
      'process.env.QINNIU_ASSESSKEY': JSON.stringify(env.QINNIU_ASSESSKEY),
      'process.env.QINNIU_SECRETKEY': JSON.stringify(env.QINNIU_SECRETKEY),
      'process.env.QINIU_URL': JSON.stringify(env.QINIU_URL),
      ...defineLiveIngestEnv,
    },
    resolve: {
      extensions: ['.ts', '.js'],
      alias: {
        "@": resolve(__dirname, './src'),
        "@mooc/db-shared": resolve(__dirname, '../packages/db-shared/src'),
      }
    }
  }
})