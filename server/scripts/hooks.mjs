export async function resolve(spec, ctx, next) {
  if (/^\.\.?\//.test(spec) && spec.endsWith(".js")) {
    try { return await next(spec.slice(0, -3) + ".ts", ctx); } catch { /* dùng bản gốc */ }
  }
  return next(spec, ctx);
}
