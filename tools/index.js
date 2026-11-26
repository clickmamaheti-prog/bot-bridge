// Daftarkan semua tool ke registry.
const searchTool = require('./search');
const scrapeTool = require('./scrape');
const { generate_image, edit_image } = require('./image');
const describeTool = require('./vision');
const videoTool = require('./video');
const browserTool = require('./browser');
const { create_document, read_document, list_files, read_pdf, create_docx, create_xlsx, read_xlsx } = require('./docs');
const codeTool = require('./code');
const { remember, recall_memory, reset_history, list_skills } = require('./memory');
const { job_status, cancel_job } = require('./jobs');
const { reload_skills, enable_skill, disable_skill } = require('./skills');
const {
  discover_skills, audit_skill, install_skill, approve_skill_install,
  reject_skill_install, list_skill_sources, remove_skill, update_skill,
  rollback_skill_install, skill_status
} = require('./skills-ecosystem');
const { ui_search, build_landing_page } = require('./ui');
const {
  facebook_connect, facebook_complete, facebook_status,
  facebook_me, facebook_feed, facebook_disconnect, list_connectors
} = require('./connectors');

function registerAll(registry) {
  for (const t of [
    searchTool, scrapeTool, generate_image, edit_image, describeTool, videoTool, browserTool,
    create_document, read_document, list_files, read_pdf, create_docx, create_xlsx, read_xlsx,
    codeTool, ui_search, build_landing_page,
    remember, recall_memory, reset_history, list_skills,
    job_status, cancel_job,
    reload_skills, enable_skill, disable_skill,
    discover_skills, audit_skill, install_skill, approve_skill_install,
    reject_skill_install, list_skill_sources, remove_skill, update_skill,
    rollback_skill_install, skill_status,
    facebook_connect, facebook_complete, facebook_status,
    facebook_me, facebook_feed, facebook_disconnect, list_connectors
  ]) {
    registry.register(t);
  }
  return registry;
}

module.exports = { registerAll };
