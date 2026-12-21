import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = join(root, 'THIRD_PARTY_NOTICES.txt')

const packages = [
  {
    name: 'Electron',
    packageName: 'electron',
    license: 'MIT',
    note: 'Chromium and other components bundled with Electron are covered by LICENSES.chromium.html, which is retained next to the application executable.',
  },
  {
    name: 'electron-updater',
    packageName: 'electron-updater',
  },
  {
    name: 'Vue.js',
    packageName: 'vue',
    bundledPackages: ['@vue/reactivity', '@vue/runtime-core', '@vue/runtime-dom', '@vue/shared'],
  },
  {
    name: 'Lucide',
    packageName: 'lucide-vue-next',
    license: 'ISC (portions derived from Feather are MIT)',
  },
  {
    name: 'mediabunny',
    packageName: 'mediabunny',
    sourceNote: true,
  },
  {
    name: 'Zod',
    packageName: 'zod',
  },
  {
    name: 'Tailwind CSS',
    packageName: 'tailwindcss',
    note: 'Tailwind CSS is used at build time to generate the application CSS.',
  },
]

const fonts = [
  {
    name: 'Noto Sans SC Bold',
    version: '2.004',
    license: 'SIL Open Font License 1.1',
    source: 'https://github.com/notofonts/noto-cjk/tree/main/Sans/SubsetOTF/SC',
    licensePath: join(root, 'src/renderer/src/assets/fonts/OFL.txt'),
  },
]

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function packageRoot(packageName) {
  const path = join(root, 'node_modules', ...packageName.split('/'))
  if (!existsSync(path)) {
    throw new Error(`Missing installed package: ${packageName}. Run pnpm install first.`)
  }
  return path
}

function sourceUrl(manifest) {
  const value =
    typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url
  if (!value) return manifest.homepage ?? ''
  return value.replace(/^git\+/, '').replace(/\.git$/, '')
}

function formatPackage(entry) {
  const packagePath = packageRoot(entry.packageName)
  const manifest = readJson(join(packagePath, 'package.json'))
  const licensePath = join(packagePath, 'LICENSE')
  if (!existsSync(licensePath)) {
    throw new Error(`Missing LICENSE file: ${licensePath}`)
  }

  const lines = [
    '='.repeat(80),
    `${entry.name} ${manifest.version}`,
    `License: ${entry.license ?? manifest.license}`,
  ]
  if (entry.bundledPackages) {
    lines.push(`Bundled packages: ${entry.bundledPackages.join(', ')}`)
  }
  const repository = sourceUrl(manifest)
  if (repository) {
    lines.push(`Source: ${repository}`)
  }
  if (entry.sourceNote) {
    lines.push(
      `Source package: https://www.npmjs.com/package/${entry.packageName}/v/${manifest.version}`,
    )
  }
  if (entry.note) {
    lines.push(`Note: ${entry.note}`)
  }
  lines.push('-'.repeat(80), readFileSync(licensePath, 'utf8').trim())
  return lines.join('\n')
}

function formatFont(entry) {
  const lines = [
    '='.repeat(80),
    `${entry.name} ${entry.version}`,
    `License: ${entry.license}`,
    `Source: ${entry.source}`,
    '-'.repeat(80),
    readFileSync(entry.licensePath, 'utf8').trim(),
  ]
  return lines.join('\n')
}

function buildNotice() {
  const app = readJson(join(root, 'package.json'))
  const header = [
    'THIRD-PARTY NOTICES',
    '===================',
    '',
    `${app.name} ${app.version}`,
    '',
    'This file contains copyright and license notices for third-party software',
    'distributed with this application. The application source code is covered',
    'by its own MIT license in LICENSE.',
    '',
    'Electron and Chromium runtime notices are retained by electron-builder as',
    'LICENSE.electron.txt and LICENSES.chromium.html in the installation directory.',
    '',
  ].join('\n')

  return `${header}${[...packages.map(formatPackage), ...fonts.map(formatFont)].join('\n\n')}\n`
}

const notice = buildNotice()
if (process.argv.includes('--check')) {
  if (!existsSync(outputPath) || readFileSync(outputPath, 'utf8') !== notice) {
    throw new Error('THIRD_PARTY_NOTICES.txt is stale. Run pnpm notices:generate.')
  }
  console.log('Third-party notices are up to date.')
} else {
  writeFileSync(outputPath, notice, 'utf8')
  console.log(`Wrote ${relative(root, outputPath)}.`)
}
