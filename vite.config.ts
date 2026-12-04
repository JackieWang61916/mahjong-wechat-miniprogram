import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { initPreContext } from '@dcloudio/uni-cli-shared'

// The pinned CLI and platform compiler load separate preprocessing contexts.
// Initialize the platform compiler's context before it reads pages.json.
if (process.env.UNI_PLATFORM) initPreContext(process.env.UNI_PLATFORM)

export default defineConfig({
  plugins: [uni()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
})
