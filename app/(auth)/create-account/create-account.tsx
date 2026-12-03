"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";

import { Icons } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { OAuthSignIn } from "@/components/auth/oauth-signin";
import { PasswordInput } from "@/components/ui/password-input";

import { signUpWithEmail } from "./actions";
import { getClientAuthTransientErrorMessage } from "@/lib/auth-flow-client-errors";

type CreateAccountFormProps = {
  referralCodeFromUrl?: string;
};

const MIN_PASSWORD_LEN = 8;

/**
 * Kayıt: yalnızca e-posta + şifre. Doğrulama maili yok; hesap hemen açılır
 * ve kullanıcı sınıf/okul seçimine (onboarding) gider.
 */
export function CreateAccountForm({ referralCodeFromUrl }: CreateAccountFormProps) {
  const referralCookieSynced = useRef(false);
  const [isLoading, setIsLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const router = useRouter();

  useEffect(() => {
    if (!referralCodeFromUrl || referralCookieSynced.current) return;
    referralCookieSynced.current = true;
    void fetch("/api/referral/set-cookie", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: referralCodeFromUrl }),
    }).catch(() => {});
  }, [referralCodeFromUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    if (password.length < MIN_PASSWORD_LEN) {
      toast.error(`Şifre en az ${MIN_PASSWORD_LEN} karakter olmalıdır.`);
      return;
    }

    try {
      setIsLoading(true);
      const fd = new FormData();
      fd.set("email", email.trim());
      fd.set("password", password);
      // Kayıt butonunun altındaki bilgilendirme metni: butona basmak kabul anlamına gelir.
      fd.set("legalAccepted", "1");
      if (referralCodeFromUrl) {
        fd.set("referralCode", referralCodeFromUrl);
      }
      const result = await signUpWithEmail(fd);
      if (!result.ok) {
        toast.error(result.error);
        setIsLoading(false);
        return;
      }
      toast.success("Hesabın oluşturuldu. Şimdi sınıfını ve okulunu seçelim!");
      router.push("/onboarding");
      router.refresh();
    } catch (err) {
      toast.error(getClientAuthTransientErrorMessage(err));
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex w-full min-w-0 flex-col space-y-4">
      <input
        id="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        placeholder="E-posta"
        className="w-full min-w-0 rounded-xl border border-border bg-background p-3 transition-opacity focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={isLoading}
        required
      />
      <PasswordInput
        id="password"
        placeholder={`Şifre (en az ${MIN_PASSWORD_LEN} karakter)`}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={isLoading}
        required
        minLength={MIN_PASSWORD_LEN}
        autoComplete="new-password"
      />

      <Button
        className="w-full transition-all"
        type="submit"
        disabled={isLoading}
        variant="secondary"
        style={{
          opacity: isLoading ? 0.6 : 1,
          cursor: isLoading ? "not-allowed" : "pointer",
          pointerEvents: isLoading ? "none" : "auto",
        }}
      >
        {isLoading ? (
          <>
            <Icons.spinner className="mr-2 h-4 w-4 animate-spin" />
            Hesap oluşturuluyor...
          </>
        ) : (
          "Kayıt Ol"
        )}
      </Button>

      <p className="text-xs leading-snug text-muted-foreground">
        Kayıt olarak{" "}
        <Link prefetch={false} href="/yasal/kullanim-sartlari" target="_blank" rel="noopener" className="font-medium text-suk-brand hover:underline">
          Kullanım Şartları
        </Link>
        &apos;nı kabul etmiş olursun. Verilerinin nasıl işlendiğini{" "}
        <Link prefetch={false} href="/yasal/kvkk" target="_blank" rel="noopener" className="font-medium text-suk-brand hover:underline">
          KVKK Aydınlatma Metni
        </Link>{" "}
        ve{" "}
        <Link prefetch={false} href="/yasal/gizlilik" target="_blank" rel="noopener" className="font-medium text-suk-brand hover:underline">
          Gizlilik Politikası
        </Link>
        &apos;nda bulabilirsin.
      </p>

      <p className="text-center text-sm mt-2">
        Zaten bir hesabın var mı?{" "}
        <Link
          prefetch={false}
          href="/login"
          className="font-semibold text-suk-brand underline hover:text-suk-brand-hover"
        >
          Giriş Yap
        </Link>
      </p>

      <OAuthSignIn isLoading={isLoading} onLoadingChange={setIsLoading} redirectUrl="/learn" />
    </form>
  );
}
