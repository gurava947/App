import { useEffect, useState, type FormEvent } from "react";

type LoginMode = "signIn" | "signUp" | "forgotPassword" | "verifyEmail" | "resetPassword";

export function LoginPage({ onLogin, onSignup, onVerifyEmail, onRequestPasswordReset, onResetPassword, error, secureLogin, supabaseAuth, supabaseRecovery }: {
  onLogin: (name: string, email: string, password: string) => Promise<void>;
  onSignup: (name: string, email: string, password: string, adminSetupToken: string) => Promise<string | void>;
  onVerifyEmail: (token: string) => Promise<void>;
  onRequestPasswordReset: (email: string) => Promise<string>;
  onResetPassword: (token: string, password: string) => Promise<void>;
  error: string;
  secureLogin: boolean;
  supabaseAuth: boolean;
  supabaseRecovery: boolean;
}) {
  const search = new URLSearchParams(window.location.search);
  const verificationToken = search.get("verify") ?? "";
  const resetToken = search.get("reset") ?? "";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [adminSetupToken, setAdminSetupToken] = useState("");
  const [mode, setMode] = useState<LoginMode>(
    verificationToken ? "verifyEmail" : resetToken || supabaseRecovery ? "resetPassword" : supabaseAuth ? "signUp" : "signIn",
  );
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    if (supabaseRecovery) setMode("resetPassword");
  }, [supabaseRecovery]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    setSuccessMessage("");
    setBusy(true);
    try {
      if (mode === "verifyEmail") {
        await onVerifyEmail(verificationToken);
      } else if (mode === "forgotPassword") {
        setSuccessMessage(await onRequestPasswordReset(email.trim()));
      } else if (mode === "resetPassword") {
        if (password !== confirmPassword) throw new Error("Passwords do not match.");
        await onResetPassword(resetToken, password);
        window.history.replaceState(null, "", window.location.pathname);
        setPassword("");
        setConfirmPassword("");
        setMode("signIn");
        setSuccessMessage("Password updated. Sign in with your new password.");
      } else if (mode === "signUp") {
        const message = await onSignup(name.trim(), email.trim(), password, adminSetupToken);
        setSuccessMessage(message ?? "If this email can be registered, a verification link will arrive in its inbox.");
      } else {
        await onLogin(name.trim(), email.trim(), password);
      }
    } catch (actionError) {
      setFormError(actionError instanceof Error ? actionError.message : "Could not complete the request.");
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "verifyEmail" ? "Verify your email"
    : mode === "resetPassword" ? "Choose a new password"
      : mode === "forgotPassword" ? "Reset your password"
        : mode === "signUp" ? "Create your account" : "Welcome to INChat";

  return <main className="login-screen">
    <form className="login-card" onSubmit={submit}>
      <span className="brand-mark login-mark">IN</span>
      <div className="eyebrow">{secureLogin ? "SECURE SIGN IN" : "YOUR LOCAL INBOX"}</div>
      <h1>{title}</h1>
      {mode === "verifyEmail"
        ? <p>Open this page from the verification email, then confirm to activate your account.</p>
        : mode === "resetPassword"
          ? <p>Choose a new password for your INChat account.</p>
          : mode === "forgotPassword"
            ? <p>If an account exists for the email, we will send a password reset link.</p>
            : <p>{secureLogin
              ? mode === "signUp" ? "Create an account to find people, send connection requests, and chat after they accept." : "Sign in to find people and connect. Chats and calls open after they accept."
              : "Sign in to your account, find the other person, and send a connection request. Chats and calls open after they accept."}</p>}
      {mode === "verifyEmail" ? <>
        {!verificationToken && <div className="login-error" role="alert">This verification link is missing its token.</div>}
        <button className="primary-button login-submit" type="submit" disabled={busy || !verificationToken}>{busy ? "Verifying…" : "Verify email and sign in"}</button>
      </> : <>
        {(mode === "signUp" || (!secureLogin && mode === "signIn")) && <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={60} required /></label>}
        {(mode === "signIn" || mode === "signUp" || mode === "forgotPassword") && <label>Email<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" required /></label>}
        {(mode === "signIn" || mode === "signUp" || mode === "resetPassword") && <label>{mode === "resetPassword" ? "New password" : "Password"}<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete={mode === "signUp" || mode === "resetPassword" ? "new-password" : "current-password"} minLength={secureLogin ? 12 : undefined} maxLength={256} required={secureLogin} /></label>}
        {mode === "resetPassword" && <label>Confirm new password<input value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} type="password" autoComplete="new-password" minLength={secureLogin ? 12 : undefined} maxLength={256} required /></label>}
        {(formError || error) && <div className="login-error" role="alert">{formError || error}</div>}
        {successMessage && <div className="login-success" role="status">{successMessage}</div>}
        {mode === "resetPassword" && !resetToken && !supabaseRecovery && <div className="login-error" role="alert">This reset link is missing its token.</div>}
        <button className="primary-button login-submit" type="submit" disabled={busy || (mode === "resetPassword" && !resetToken && !supabaseRecovery)}>{busy ? "Please wait…" : mode === "forgotPassword" ? "Send reset link" : mode === "resetPassword" ? "Update password" : mode === "signUp" ? "Create account" : secureLogin ? "Sign in" : "Continue"}</button>
        {secureLogin && mode === "signIn" && <button className="text-button" type="button" onClick={() => { setMode("forgotPassword"); setFormError(""); setSuccessMessage(""); }}>Forgot password?</button>}
        <small>{supabaseAuth
          ? mode === "signUp" ? "Use at least 12 characters. Verify your email before signing in." : "Supabase verifies your email and password. Use a unique password with at least 12 characters."
          : secureLogin ? "Use a unique password with at least 12 characters." : "Local demo login. Password is optional in development."}</small>
        {secureLogin && (mode === "signIn" || mode === "signUp") && <button className="text-button" type="button" onClick={() => { setMode(mode === "signIn" ? "signUp" : "signIn"); setFormError(""); setSuccessMessage(""); }}>{mode === "signIn" ? "Create an account" : "I already have an account"}</button>}
        {mode === "forgotPassword" && <button className="text-button" type="button" onClick={() => { setMode("signIn"); setFormError(""); setSuccessMessage(""); }}>Back to sign in</button>}
        {secureLogin && mode === "signUp" && <details className="login-admin-setup">
          <summary>Administrator setup (optional)</summary>
          <label>Setup token<input value={adminSetupToken} onChange={(event) => setAdminSetupToken(event.target.value)} type="password" autoComplete="off" maxLength={256} /></label>
        </details>}
      </>}
    </form>
  </main>;
}
