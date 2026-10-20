/*
 * The content model (the built-in collections and the plugins'): the plugin loader registers it once every plugin
 * has loaded (cleanup step 6). Re-exported for the API's tests, which register the built-in one themselves.
 */
export { contentModel, registerContentModel } from '@shadestack/core/services'
