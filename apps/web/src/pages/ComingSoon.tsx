import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export function ComingSoon() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center px-4 py-12 text-center">
      <p className="mb-4 text-lg">{t("play.comingSoon")}</p>
      <Link className="text-blue-600 underline" to="/">
        {t("play.home")}
      </Link>
    </main>
  );
}
