import { useEffect, useState, type ReactNode } from "react";
import { lazyPage as lazy } from "../conts/pageTiming";
import { LazySlot } from "../components/LazySlot";
import { useAuth } from "./AuthContext";
import {
  HOUZS_COMPANY_CODE,
  defaultBrandingForCompany,
  hostDefaultCompanyCode,
  shortCompanyName,
} from "../lib/branding";
import { useIsMobile, useShowsPhoneShell } from "../mobile/useIsMobile";
import { CONTS_EMBEDDED, PHONE_DESIGNED, tellSignedOut } from "../conts/embed";

const MobileApp = lazy(() =>
  import("../mobile/MobileApp").then((m) => ({ default: m.MobileApp })),
);
const MobileLogin = lazy(() =>
  import("../mobile/MobileLogin").then((m) => ({ default: m.MobileLogin })),
);

const LoginScreen = lazy(() =>
  import("./AuthScreens").then((m) => ({ default: m.LoginScreen })),
);
const ForgotPasswordScreen = lazy(() =>
  import("./AuthScreens").then((m) => ({ default: m.ForgotPasswordScreen })),
);
const BootstrapScreen = lazy(() =>
  import("./AuthScreens").then((m) => ({ default: m.BootstrapScreen })),
);
const AcceptInviteScreen = lazy(() =>
  import("./AuthScreens").then((m) => ({ default: m.AcceptInviteScreen })),
);

function AuthSplash() {
  return (
    <div className="paper-grain flex min-h-screen items-center justify-center">
      <div className="font-display text-[12px] uppercase tracking-brand text-ink-muted">
        {hostDefaultCompanyCode() === HOUZS_COMPANY_CODE
          ? "The Conts"
          : shortCompanyName(
              defaultBrandingForCompany(hostDefaultCompanyCode()).companyName,
            )}{" "}
        · Loading
      </div>
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading, hasUsers } = useAuth();
  const isMobile = useIsMobile();
  const mobileEnabled = isMobile && !CONTS_EMBEDDED && hostDefaultCompanyCode() === HOUZS_COMPANY_CODE;
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    if (!CONTS_EMBEDDED) return;
    const moved = () => setPath(window.location.pathname);
    window.addEventListener("popstate", moved);
    window.addEventListener("conts:moved", moved);
    return () => { window.removeEventListener("popstate", moved); window.removeEventListener("conts:moved", moved); };
  }, []);
  const phoneShell = mobileEnabled || (isMobile && CONTS_EMBEDDED && hostDefaultCompanyCode() === HOUZS_COMPANY_CODE && PHONE_DESIGNED.test(path));
  useShowsPhoneShell(phoneShell && !loading && !!user);

  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const slotKey = (screen: string) => `authgate:${screen}:${hash}`;

  const isSignedOut = !loading && !user;
  useEffect(() => {
    if (isSignedOut) tellSignedOut();
  }, [isSignedOut]);

  if (loading) {
    return <AuthSplash />;
  }

  if (hasUsers === false) {
    return (
      <LazySlot resetKey={slotKey("bootstrap")} fallback={<AuthSplash />}>
        <BootstrapScreen />
      </LazySlot>
    );
  }

  if (!user) {
    if (hash.startsWith("#invite=")) {
      return (
        <LazySlot resetKey={slotKey("invite")} fallback={<AuthSplash />}>
          <AcceptInviteScreen />
        </LazySlot>
      );
    }
    if (hash === "#forgot") {
      return (
        <LazySlot resetKey={slotKey("forgot")} fallback={<AuthSplash />}>
          <ForgotPasswordScreen />
        </LazySlot>
      );
    }
    return mobileEnabled ? (
      <LazySlot resetKey={slotKey("login-mobile")} fallback={null}>
        <MobileLogin />
      </LazySlot>
    ) : (
      <LazySlot resetKey={slotKey("login")} fallback={<AuthSplash />}>
        <LoginScreen />
      </LazySlot>
    );
  }

  return phoneShell ? (
    <LazySlot resetKey={slotKey("shell-mobile")} fallback={null}>
      <MobileApp />
    </LazySlot>
  ) : (
    <>{children}</>
  );
}
