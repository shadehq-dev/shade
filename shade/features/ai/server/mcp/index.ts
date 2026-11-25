// Exactly the names something outside core imports through `@shadestack/core/mcp` (step 4 of the inventory refactor,
// batch C6): the API loads the HTTP handler lazily.
export { handleMcpHttpRequest } from './http.ts'
