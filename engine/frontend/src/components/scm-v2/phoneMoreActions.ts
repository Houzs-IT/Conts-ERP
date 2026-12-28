export const phoneMoreHeaderClass = (phoneOpen: boolean): string =>
  `${phoneOpen ? "block" : "hidden"} -mx-4 border-b border-border bg-bg/95 px-4 py-4 backdrop-blur-sm sm:-mx-6 sm:px-6 md:sticky md:top-0 md:z-10 md:block max-md:[&_.flex-shrink-0]:shrink`;

export const PHONE_MORE_BUTTON = "-mr-3 inline-flex h-11 w-11 items-center justify-center text-sidebar-ink-muted";
