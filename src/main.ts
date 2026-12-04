import { createSSRApp } from 'vue'
import App from './App.vue'
import './styles.css'
// #ifdef H5
import './android-scoreboard.css'
// #endif

export function createApp() {
  const app = createSSRApp(App)
  return { app }
}
