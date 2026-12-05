/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const projectRoot = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

Module._resolveFilename = function resolveTypeScriptModules(request, parent, isMain, options) {
  if (request.startsWith("@/lib/")) {
    const aliased = path.join(projectRoot, "src", request.slice(2));
    if (fs.existsSync(`${aliased}.ts`)) return originalResolveFilename.call(this, `${aliased}.ts`, parent, isMain, options);
  }
  if (parent && request.startsWith(".")) {
    const relative = path.resolve(path.dirname(parent.filename), request);
    if (!path.extname(relative) && fs.existsSync(`${relative}.ts`)) {
      return originalResolveFilename.call(this, `${relative}.ts`, parent, isMain, options);
    }
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

Module._extensions[".ts"] = function loadTypeScript(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  });
  module._compile(compiled.outputText, filename);
};
