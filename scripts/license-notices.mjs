import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY_PATH = join(ROOT, 'licenses', 'registry.json')
const TEXTS_DIR = join(ROOT, 'licenses', 'texts')

const TARGETS = {
  desktop: {
    appDir: join(ROOT, 'apps', 'desktop'),
    product: 'TeyvatReel',
    noticesPath: join(ROOT, 'apps', 'desktop', 'THIRD_PARTY_NOTICES.txt'),
    licensePath: join(ROOT, 'apps', 'desktop', 'LICENSE'),
    extraHeader: [
      'Electron and Chromium runtime notices are retained by electron-builder as',
      'LICENSE.electron.txt and LICENSES.chromium.html in the installation directory.',
    ],
  },
  'mobile-android': {
    appDir: join(ROOT, 'apps', 'mobile'),
    product: 'TeyvatReel',
    noticesPath: join(ROOT, 'apps', 'mobile', 'static', 'licenses', 'THIRD_PARTY_NOTICES.txt'),
    licensePath: join(ROOT, 'apps', 'mobile', 'static', 'licenses', 'LICENSE.txt'),
    extraHeader: [
      'The same notices are available in the app under Settings > Open Source',
      'Licenses.',
    ],
  },
}

const CATALOG_PATH = join(ROOT, 'apps', 'mobile', 'features', 'mobile-license-catalog.ts')

const LICENSE_TEXT_TITLES = {
  MIT: 'MIT License',
  ISC: 'ISC License',
  'BlueOak-1.0.0': 'Blue Oak Model License 1.0.0',
  'Python-2.0': 'Python 2.0 License',
  'MPL-2.0': 'Mozilla Public License 2.0',
  'OFL-1.1': 'SIL Open Font License 1.1',
  'Apache-2.0': 'Apache License 2.0',
  'Lucide-ISC-MIT': 'ISC License and MIT License',
  'DCloud-Android-ThirdPartyNotices': 'DCloud Android Third-Party Legal Notices',
}

const SCOPE_ORDER = {
  platform: 0,
  runtime: 1,
  bundled: 2,
  asset: 3,
  'platform-notice': 4,
}

const VALID_TARGETS = new Set(Object.keys(TARGETS))
const VALID_SCOPES = new Set(Object.keys(SCOPE_ORDER))

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function readText(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

function normalizeLegalText(text) {
  return text.replace(/\r\n/g, '\n').trim() + '\n'
}

function pnpm(args) {
  const options = { cwd: ROOT, encoding: 'utf8' }
  const npmExecPath = process.env.npm_execpath
  const npmExecIsScript = typeof npmExecPath === 'string' && /\.(?:c?js|mjs)$/i.test(npmExecPath)
  let result =
    typeof npmExecPath === 'string' && npmExecPath.length > 0 && npmExecIsScript
      ? spawnSync(process.execPath, [npmExecPath, ...args], options)
      : spawnSync(
          typeof npmExecPath === 'string' && npmExecPath.length > 0 ? npmExecPath : 'pnpm',
          args,
          options,
        )
  if (result.error !== undefined && process.platform === 'win32') {
    result = spawnSync('pnpm.cmd', args, { ...options, shell: true })
  }
  if (result.status !== 0) {
    throw new Error(
      `pnpm ${args.join(' ')} failed:\n${result.error?.message ?? ''}\n${result.stderr ?? ''}`,
    )
  }
  return result.stdout
}

function listProductionDependencies(filter) {
  const output = pnpm(['--filter', filter, 'list', '--prod', '--depth', 'Infinity', '--json'])
  const start = output.indexOf('[')
  if (start < 0) throw new Error(`Unexpected pnpm JSON output for ${filter}`)

  const roots = JSON.parse(output.slice(start))
  const packages = new Map()

  function walk(dependencies) {
    if (dependencies === undefined || dependencies === null) return
    for (const [name, info] of Object.entries(dependencies)) {
      if (typeof info.version === 'string' && !info.version.startsWith('link:')) {
        packages.set(name, { version: info.version, path: info.path })
      }
      if (info.dependencies) walk(info.dependencies)
    }
  }

  for (const item of roots) walk(item.dependencies)
  return packages
}

function readPackageManifest(appDir, packageName, productionPackages) {
  const candidates = [
    join(appDir, 'node_modules', ...packageName.split('/'), 'package.json'),
    productionPackages.get(packageName)?.path,
  ]

  for (const candidate of candidates) {
    if (candidate === undefined) continue
    const manifestPath = candidate.endsWith('package.json')
      ? candidate
      : join(candidate, 'package.json')
    if (existsSync(manifestPath)) return readJson(manifestPath)
  }

  throw new Error(`Cannot resolve installed package ${packageName} from ${relative(ROOT, appDir)}`)
}

function loadRegistry() {
  if (!existsSync(REGISTRY_PATH)) {
    throw new Error('Missing licenses/registry.json. Run pnpm notices:generate first.')
  }

  const registry = readJson(REGISTRY_PATH)
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.components)) {
    throw new Error('licenses/registry.json has an unsupported schema version.')
  }

  const errors = []
  const ids = new Set()
  const referencedTexts = new Set()

  for (const component of registry.components) {
    const label = component?.id ?? '(missing id)'
    if (typeof component?.id !== 'string' || component.id.length === 0) {
      errors.push('A component is missing a string id.')
      continue
    }
    if (ids.has(component.id)) errors.push(`Duplicate component id: ${component.id}`)
    ids.add(component.id)

    for (const field of ['name', 'version', 'license', 'licenseText', 'source']) {
      if (typeof component[field] !== 'string' || component[field].length === 0) {
        errors.push(`${label}: missing ${field}.`)
      }
    }
    if (!Array.isArray(component.copyright)) {
      errors.push(`${label}: copyright must be an array.`)
    }
    if (!Array.isArray(component.targets) || component.targets.length === 0) {
      errors.push(`${label}: targets must be a non-empty array.`)
    } else {
      for (const target of component.targets) {
        if (!VALID_TARGETS.has(target)) errors.push(`${label}: unknown target ${target}.`)
      }
    }
    if (!VALID_SCOPES.has(component.scope))
      errors.push(`${label}: unknown scope ${component.scope}.`)
    if (component.ecosystem === 'npm' && typeof component.packageName !== 'string') {
      errors.push(`${label}: npm components require packageName.`)
    }
    if (component.ecosystem === 'maven' && typeof component.coordinate !== 'string') {
      errors.push(`${label}: maven components require coordinate.`)
    }

    if (typeof component.licenseText === 'string') {
      referencedTexts.add(component.licenseText)
      const textPath = join(TEXTS_DIR, `${component.licenseText}.txt`)
      if (!existsSync(textPath)) errors.push(`${label}: missing license text ${textPath}`)
    }
  }

  for (const fileName of readdirSync(TEXTS_DIR)) {
    if (!fileName.endsWith('.txt')) continue
    const textId = fileName.slice(0, -'.txt'.length)
    if (!referencedTexts.has(textId)) {
      errors.push(`Unreferenced license text: licenses/texts/${fileName}`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`License registry validation failed:\n- ${errors.join('\n- ')}`)
  }

  return registry
}

function compareDependencySet(label, discovered, expected) {
  const errors = []
  for (const [name, version] of expected) {
    const actual = discovered.get(name)
    if (actual === undefined) {
      errors.push(`${label}: registered ${name}@${version} is not installed.`)
    } else if (actual.version !== version) {
      errors.push(`${label}: ${name} is ${actual.version}, registry says ${version}.`)
    }
  }
  for (const [name, info] of discovered) {
    if (!expected.has(name)) {
      errors.push(`${label}: ${name}@${info.version} is installed but not registered.`)
    }
  }
  return errors
}

function auditRegistry(registry) {
  const errors = []
  const components = registry.components
  const desktopProduction = listProductionDependencies('./apps/desktop')
  const mobileProduction = listProductionDependencies('./apps/mobile')

  const desktopRuntime = new Map(
    components
      .filter(
        (component) =>
          component.targets.includes('desktop') &&
          component.ecosystem === 'npm' &&
          component.scope === 'runtime',
      )
      .map((component) => [component.packageName, component.version]),
  )
  errors.push(...compareDependencySet('desktop', desktopProduction, desktopRuntime))

  const mobileNpm = new Map(
    components
      .filter(
        (component) =>
          component.targets.includes('mobile-android') &&
          component.ecosystem === 'npm' &&
          (component.scope === 'runtime' || component.scope === 'bundled'),
      )
      .map((component) => [component.packageName, component.version]),
  )
  errors.push(...compareDependencySet('mobile', mobileProduction, mobileNpm))

  for (const component of components) {
    if (!component.targets.includes('desktop')) continue
    if (component.ecosystem !== 'npm') continue
    if (component.scope !== 'platform' && component.scope !== 'bundled') continue

    try {
      const manifest = readPackageManifest(
        TARGETS.desktop.appDir,
        component.packageName,
        desktopProduction,
      )
      if (manifest.version !== component.version) {
        errors.push(
          `desktop: ${component.packageName} is ${manifest.version}, registry says ${component.version}.`,
        )
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  for (const component of components) {
    if (!component.targets.includes('mobile-android')) continue
    if (component.ecosystem !== 'npm' || component.scope !== 'bundled') continue
    try {
      const manifest = readPackageManifest(
        TARGETS['mobile-android'].appDir,
        component.packageName,
        mobileProduction,
      )
      if (manifest.version !== component.version) {
        errors.push(
          `mobile: ${component.packageName} is ${manifest.version}, registry says ${component.version}.`,
        )
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  const mavenConfigPath = join(
    ROOT,
    'apps',
    'mobile',
    'uni_modules',
    'teyvat-media',
    'utssdk',
    'app-android',
    'config.json',
  )
  if (!existsSync(mavenConfigPath)) {
    errors.push('mobile: teyvat-media Android dependency config is missing.')
  } else {
    const mavenConfig = readJson(mavenConfigPath)
    const installed = new Set(mavenConfig.dependencies ?? [])
    const registered = new Set(
      components
        .filter(
          (component) =>
            component.targets.includes('mobile-android') && component.ecosystem === 'maven',
        )
        .map((component) => component.coordinate),
    )
    for (const coordinate of registered) {
      if (!installed.has(coordinate)) {
        errors.push(`mobile: registered Maven dependency ${coordinate} is not declared.`)
      }
    }
    for (const coordinate of installed) {
      if (!registered.has(coordinate)) {
        errors.push(`mobile: Maven dependency ${coordinate} is not registered.`)
      }
    }
  }

  const notices = components.filter(
    (component) =>
      component.targets.includes('mobile-android') && component.scope === 'platform-notice',
  )
  if (notices.length === 0) {
    errors.push('mobile: no DCloud Android third-party notice is registered.')
  }

  const font = components.find(
    (component) =>
      component.targets.includes('desktop') &&
      component.ecosystem === 'asset' &&
      component.packageName === undefined,
  )
  if (font === undefined) {
    errors.push('desktop: no bundled font asset is registered.')
  } else if (
    !existsSync(
      join(
        ROOT,
        'apps',
        'desktop',
        'src',
        'renderer',
        'src',
        'assets',
        'fonts',
        'NotoSansSC-Bold.otf',
      ),
    )
  ) {
    errors.push('desktop: Noto Sans SC Bold font file is missing.')
  }

  if (errors.length > 0) {
    throw new Error(`License audit failed:\n- ${errors.join('\n- ')}`)
  }
}

function sortedComponents(registry, target) {
  const scopeOrder =
    target === 'mobile-android' ? { bundled: 0, runtime: 1, 'platform-notice': 2 } : SCOPE_ORDER

  return registry.components
    .filter((component) => component.targets.includes(target))
    .slice()
    .sort((left, right) => {
      const scopeDifference = scopeOrder[left.scope] - scopeOrder[right.scope]
      if (scopeDifference !== 0) return scopeDifference
      return left.name.localeCompare(right.name, 'en')
    })
}

function renderComponent(component) {
  const lines = [
    '-'.repeat(80),
    `${component.name} ${component.version}`,
    `License: ${component.license}`,
  ]
  for (const copyright of component.copyright) {
    lines.push(`Copyright: ${copyright}`)
  }
  lines.push(`Source: ${component.source}`)
  if (typeof component.note === 'string' && component.note.length > 0) {
    lines.push(`Note: ${component.note}`)
  }
  return lines.join('\n')
}

function usedLicenseTexts(components) {
  const used = new Set()
  for (const component of components) used.add(component.licenseText)
  return [...used].sort((left, right) => {
    const leftTitle = LICENSE_TEXT_TITLES[left] ?? left
    const rightTitle = LICENSE_TEXT_TITLES[right] ?? right
    return leftTitle.localeCompare(rightTitle, 'en')
  })
}

function renderNotices(target, registry, productVersion) {
  const config = TARGETS[target]
  const components = sortedComponents(registry, target)
  const header = [
    'THIRD-PARTY NOTICES',
    '===================',
    '',
    `${config.product} ${productVersion}`,
    '',
    'This file contains the third-party software notices and license texts for',
    `${config.product}. ${config.product}'s own source code is licensed under the MIT`,
    'License; see the LICENSE file distributed with this build.',
    '',
    ...config.extraHeader,
    '',
    'The components below are those distributed with this build. Copyright notices',
    'are listed per component; the complete license texts follow in the LICENSE',
    'TEXTS section.',
    '',
    '='.repeat(80),
    'COMPONENTS',
    '='.repeat(80),
    '',
  ].join('\n')

  const componentSection = components.map(renderComponent).join('\n\n')
  const licenseSectionHeader = ['', '='.repeat(80), 'LICENSE TEXTS', '='.repeat(80), ''].join('\n')

  const licenseSection = usedLicenseTexts(components)
    .map((textId) => {
      const title = LICENSE_TEXT_TITLES[textId] ?? textId
      const text = normalizeLegalText(readText(join(TEXTS_DIR, `${textId}.txt`)))
      return ['-'.repeat(80), title, '-'.repeat(80), text.trimEnd()].join('\n')
    })
    .join('\n\n')

  return `${header}${componentSection}\n${licenseSectionHeader}${licenseSection}\n`
}

function renderCatalog(registry) {
  const components = sortedComponents(registry, 'mobile-android')
  const entryLines = components.map((component) => {
    const fields = [
      `id: ${JSON.stringify(component.id)}`,
      `name: ${JSON.stringify(component.name)}`,
      `version: ${JSON.stringify(component.version)}`,
      `license: ${JSON.stringify(component.license)}`,
      `scope: ${JSON.stringify(component.scope)}`,
      `copyright: ${JSON.stringify(component.copyright.join('\n'))}`,
      `source: ${JSON.stringify(component.source)}`,
      `note: ${JSON.stringify(component.note ?? '')}`,
      `licenseText: ${JSON.stringify(component.licenseText)}`,
    ]
    return `  {\n${fields.map((field) => `    ${field},`).join('\n')}\n  },`
  })

  const textLines = usedLicenseTexts(components).map((textId) => {
    const title = LICENSE_TEXT_TITLES[textId] ?? textId
    const text = normalizeLegalText(readText(join(TEXTS_DIR, `${textId}.txt`)))
    return `  {\n    id: ${JSON.stringify(textId)},\n    title: ${JSON.stringify(title)},\n    text: ${JSON.stringify(text)},\n  },`
  })

  return [
    '// 本文件由 scripts/license-notices.mjs 根据 licenses/registry.json 生成，请勿手工修改。',
    '',
    'export interface MobileLicenseEntry {',
    '  readonly id: string',
    '  readonly name: string',
    '  readonly version: string',
    '  readonly license: string',
    '  readonly scope: string',
    '  readonly copyright: string',
    '  readonly source: string',
    '  readonly note: string',
    '  readonly licenseText: string',
    '}',
    '',
    'export interface MobileLicenseText {',
    '  readonly id: string',
    '  readonly title: string',
    '  readonly text: string',
    '}',
    '',
    `export const MOBILE_PROJECT_LICENSE: string = ${JSON.stringify(normalizeLegalText(readText(join(ROOT, 'LICENSE'))))}`,
    '',
    'export const MOBILE_LICENSE_ENTRIES: MobileLicenseEntry[] = [',
    ...entryLines,
    ']',
    '',
    'export const MOBILE_LICENSE_TEXTS: MobileLicenseText[] = [',
    ...textLines,
    ']',
    '',
  ].join('\n')
}

function generatedFiles(registry) {
  return [
    {
      path: TARGETS.desktop.noticesPath,
      content: renderNotices(
        'desktop',
        registry,
        readJson(join(TARGETS.desktop.appDir, 'package.json')).version,
      ),
    },
    {
      path: TARGETS.desktop.licensePath,
      content: normalizeLegalText(readText(join(ROOT, 'LICENSE'))),
    },
    {
      path: TARGETS['mobile-android'].noticesPath,
      content: renderNotices(
        'mobile-android',
        registry,
        readJson(join(TARGETS['mobile-android'].appDir, 'package.json')).version,
      ),
    },
    {
      path: TARGETS['mobile-android'].licensePath,
      content: normalizeLegalText(readText(join(ROOT, 'LICENSE'))),
    },
    { path: CATALOG_PATH, content: renderCatalog(registry) },
  ]
}

function generate(registry) {
  for (const file of generatedFiles(registry)) {
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(file.path, file.content, 'utf8')
    console.log(`Wrote ${relative(ROOT, file.path)}`)
  }
}

function check(registry) {
  const stale = []
  for (const file of generatedFiles(registry)) {
    if (!existsSync(file.path) || readFileSync(file.path, 'utf8') !== file.content) {
      stale.push(relative(ROOT, file.path))
    }
  }
  if (stale.length > 0) {
    throw new Error(
      `Generated license files are stale:\n- ${stale.join('\n- ')}\nRun pnpm notices:generate.`,
    )
  }
  console.log('License notices are up to date.')
}

function main() {
  const command = process.argv[2] ?? 'generate'
  const registry = loadRegistry()
  auditRegistry(registry)

  if (command === 'generate') {
    generate(registry)
  } else if (command === 'check') {
    check(registry)
  } else if (command === 'audit') {
    console.log('License audit passed.')
  } else {
    throw new Error(`Unknown command: ${command}. Use generate, check, or audit.`)
  }
}

main()
