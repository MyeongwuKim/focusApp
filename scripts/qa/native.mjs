import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const nativeSource = pathToFileURL(resolve("apps/mobile/src") + "/").href;

// Node의 TS 변환은 유지하고 네이티브 소스 내부의 확장자 없는 상대 경로만 보완한다.
// 각 테스트의 registerHooks에서 만든 data: 모듈은 기본 로더로 전달한다.
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(nativeSource) && /^\.{1,2}\//.test(specifier)) {
      const url = new URL(specifier, context.parentURL);
      if (url.href.startsWith(nativeSource) && !/\.[^/]+$/.test(url.pathname)) {
        for (const suffix of [".ts", "/index.ts"]) {
          const candidate = new URL(url.href + suffix);
          if (existsSync(candidate)) return next(candidate.href, context);
        }
      }
    }
    return next(specifier, context);
  },
});
