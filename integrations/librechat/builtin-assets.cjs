const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const Module = require('node:module')

function installBuiltinSkill({ source = path.join(__dirname, 'builtins/wcpd-modeling.json'), directory = '/app/skill' } = {}) {
  const template = JSON.parse(fs.readFileSync(source, 'utf8'))
  const skill = template.skill
  if (skill.name !== 'wcpd-modeling' || !skill.body || !skill.description) throw new Error('Invalid bundled WCPD modeling skill')
  const target = path.join(directory, skill.name)
  fs.mkdirSync(target, { recursive: true })
  const frontmatter = ['---', 'name: ' + skill.name, 'description: ' + JSON.stringify(skill.description), 'metadata: ' + JSON.stringify({ displayTitle: skill.title + '（内置）', builtin: true }), 'alwaysApply: false', '---'].join('\n')
  const content = frontmatter + '\n\n' + skill.body + '\n'
  const file = path.join(target, 'SKILL.md')
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) fs.writeFileSync(file, content)
  return { id: createHash('sha1').update('deployment-skill:' + skill.name).digest('hex').slice(0, 24), file }
}

function decorateBuiltinRegistry(registry, template) {
  const id = createHash('sha1').update('deployment-skill:' + template.skill.name).digest('hex').slice(0, 24)
  const skill = registry.getById(id)
  if (skill) {
    // Native deployment skills support full access rules but do not yet project
    // display metadata into their list rows. Keep the UI Chinese as well.
    skill.displayTitle = template.skill.title + '（内置）'
    skill.category = '建模与脑图'
    skill.authorName = '系统内置'
  }
  return registry
}

if (process.env.LIBRECHAT_BUILTIN_MODELING === 'true') {
  const installed = installBuiltinSkill()
  console.info('[builtin-modeling] installed native deployment skill:', installed.id)
  const template = JSON.parse(fs.readFileSync(path.join(__dirname, 'builtins/wcpd-modeling.json'), 'utf8'))
  const original = Module.prototype.require
  let patched = false
  Module.prototype.require = function (id) {
    const api = original.apply(this, arguments)
    if (!patched && id === '@librechat/api') {
      patched = true
      if (typeof api.initializeDeploymentSkills !== 'function') throw new Error('Native deployment skill API is unavailable')
      const initialize = api.initializeDeploymentSkills
      api.initializeDeploymentSkills = async function (...args) { return decorateBuiltinRegistry(await initialize.apply(this, args), template) }
    }
    return api
  }
}
module.exports = { installBuiltinSkill, decorateBuiltinRegistry }
