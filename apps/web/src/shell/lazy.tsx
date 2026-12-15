import { type ComponentType, lazy, type LazyExoticComponent, type ReactNode, Suspense } from "react";
import { useI18n } from "../i18n/i18n";
import { getLogger } from "../logging/logger";

const log = getLogger("lazy");

/**
 * Purpose: a component from a module that is downloaded only when the component is first shown, so big screens
 * and editors stay out of the first download.
 * When the download fails (the server restarted, or the browser keeps a failed load of it), the component shows
 * {@link LoadFailed} instead of the whole page going blank: the browser tries the module again only after a reload.
 * Inputs: the module's dynamic import and the name of the component it exports.
 */
export function lazyNamed<M, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
): LazyExoticComponent<ComponentType<PropsOf<M[K]>>> {
  return lazy(async () => {
    try {
      return { default: (await load())[name] as ComponentType<PropsOf<M[K]>> };
    } catch (e) {
      log.error({ err: e, component: String(name) }, "a part of the app could not be downloaded");
      return { default: LoadFailed as ComponentType<PropsOf<M[K]>> };
    }
  });
}

/** Purpose: in place of a component whose code did not download: says so, with a button to reload the page. */
export function LoadFailed() {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="m-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-md"
    >
      <p className="min-w-48 flex-1">{t("lazy.failed")}</p>
      <button type="button" className="btn btn-pri min-h-10" onClick={() => window.location.reload()}>
        {t("session.reload")}
      </button>
    </div>
  );
}

type PropsOf<C> = C extends ComponentType<infer P> ? P : never;

/** Purpose: shows "Loading…" while a screen's code downloads. */
export function LoadingScreen({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6 text-slate-500">
          {t("common.loading")}
        </p>
      }
    >
      {children}
    </Suspense>
  );
}
