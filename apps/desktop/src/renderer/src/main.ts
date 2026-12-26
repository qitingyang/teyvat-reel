import { createApp } from 'vue'
import { applyTheme } from '@renderer/app/theme'
import { api } from '@renderer/platform/api'
import App from './App.vue'
import './styles/main.css'

async function bootstrap(): Promise<void> {
  await api.settings
    .get()
    .then((settings) => applyTheme(settings.theme))
    .catch(() => undefined)
  createApp(App).mount('#app')
}

void bootstrap()
