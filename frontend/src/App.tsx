import { lazy, Suspense } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";
import { AppShell, RequireAuth, StructureIndex, StructureLayout } from "./components/Layout";
import { Spinner } from "./components/ui";

const lz = <K extends string>(loader: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => loader().then((m) => ({ default: m[name] })));

const LoginPage = lz(() => import("./features/auth/AuthPages"), "LoginPage");
const RegisterPage = lz(() => import("./features/auth/AuthPages"), "RegisterPage");
const CompleteRegistrationPage = lz(
  () => import("./features/auth/AuthPages"),
  "CompleteRegistrationPage",
);
const ForgotPasswordPage = lz(() => import("./features/auth/AuthPages"), "ForgotPasswordPage");
const ResetPasswordPage = lz(() => import("./features/auth/AuthPages"), "ResetPasswordPage");
const HomePage = lz(() => import("./features/home/HomePage"), "HomePage");
const OnboardingPage = lz(() => import("./features/onboarding/OnboardingPage"), "OnboardingPage");
const PlanPage = lz(() => import("./features/plan/PlanPage"), "PlanPage");
const CyclesPage = lz(() => import("./features/cycles/CyclesPage"), "CyclesPage");
const CycleWizardPage = lz(() => import("./features/cycles/CycleWizardPage"), "CycleWizardPage");
const CycleFillPage = lz(() => import("./features/cycles/CycleFillPage"), "CycleFillPage");
const CycleDetailPage = lz(() => import("./features/cycles/CycleDetailPage"), "CycleDetailPage");
const OrdersPage = lz(() => import("./features/orders/OrdersPage"), "OrdersPage");
const OrderDetailPage = lz(() => import("./features/orders/OrderDetailPage"), "OrderDetailPage");
const PrepareOrdersPage = lz(
  () => import("./features/orders/prepare/PrepareOrdersPage"),
  "PrepareOrdersPage",
);
const OrderPdfPage = lz(() => import("./features/orders/OrderPdfPage"), "OrderPdfPage");
const BuffetSheetPage = lz(() => import("./features/plan/BuffetSheetPage"), "BuffetSheetPage");
const MenuPrintPage = lz(() => import("./features/plan/MenuPrintPage"), "MenuPrintPage");
const ServiceWizardPage = lz(
  () => import("./features/plan/ServiceWizardPage"),
  "ServiceWizardPage",
);
const NeedsPdfPage = lz(() => import("./features/plan/NeedsPdfPage"), "NeedsPdfPage");
const RecipesPage = lz(() => import("./features/recipes/RecipesPage"), "RecipesPage");
const RecipeDetailPage = lz(
  () => import("./features/recipes/RecipeDetailPage"),
  "RecipeDetailPage",
);
const RicettarioPage = lz(() => import("./features/recipes/RicettarioPage"), "RicettarioPage");
const ImportWordPage = lz(() => import("./features/recipes/RecipeImportPage"), "ImportWordPage");
const ImportCsvPage = lz(() => import("./features/recipes/RecipeImportPage"), "ImportCsvPage");
const SuppliersPage = lz(() => import("./features/suppliers/SuppliersPage"), "SuppliersPage");
const IngredientsPage = lz(
  () => import("./features/ingredients/IngredientsPage"),
  "IngredientsPage",
);
const StockPage = lz(() => import("./features/stock/StockPage"), "StockPage");
const SettingsPage = lz(() => import("./features/settings/SettingsPage"), "SettingsPage");
const PersonalCreatePage = lz(
  () => import("./features/copy/PersonalCreatePage"),
  "PersonalCreatePage",
);
const InstallPage = lz(() => import("./features/install/InstallPage"), "InstallPage");

function NotFound() {
  return (
    <div className="page narrow">
      <h1 className="page-title">Pagina non trovata</h1>
      <p>
        <Link to="/">Torna alla home</Link>
      </p>
    </div>
  );
}

export function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/accedi" element={<LoginPage />} />
        <Route path="/registrati" element={<RegisterPage />} />
        <Route path="/completa-registrazione" element={<CompleteRegistrationPage />} />
        <Route path="/password-dimenticata" element={<ForgotPasswordPage />} />
        <Route path="/reimposta-password" element={<ResetPasswordPage />} />
        <Route path="/installa" element={<InstallPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route index element={<HomePage />} />
            <Route path="nuova" element={<HomePage />} />
            <Route path="mio-ricettario" element={<PersonalCreatePage />} />
            <Route path="s/:sid" element={<StructureLayout />}>
              <Route index element={<StructureIndex />} />
              <Route path="benvenuto" element={<OnboardingPage />} />
              <Route path="pianifica" element={<PlanPage />} />
              <Route path="pianifica/riepilogo" element={<NeedsPdfPage />} />
              <Route path="pianifica/buffet" element={<BuffetSheetPage />} />
              <Route path="pianifica/menu" element={<MenuPrintPage />} />
              <Route path="pianifica/servizio" element={<ServiceWizardPage />} />
              <Route path="cicli" element={<CyclesPage />} />
              <Route path="cicli/nuovo" element={<CycleWizardPage />} />
              <Route path="cicli/:id/compila" element={<CycleFillPage />} />
              <Route path="cicli/:id" element={<CycleDetailPage />} />
              <Route path="ordini/prepara" element={<PrepareOrdersPage />} />
              <Route path="ordini" element={<OrdersPage />}>
                <Route path=":id" element={<OrderDetailPage />} />
              </Route>
              <Route path="ordini/:id/pdf" element={<OrderPdfPage />} />
              <Route path="ricette" element={<RecipesPage />} />
              <Route path="ricette/ricettario" element={<RicettarioPage />} />
              <Route path="ricette/importa-word" element={<ImportWordPage />} />
              <Route path="ricette/importa-csv" element={<ImportCsvPage />} />
              <Route path="ricette/nuova" element={<RecipeDetailPage />} />
              <Route path="ricette/:id" element={<RecipeDetailPage />} />
              <Route path="fornitori" element={<SuppliersPage />} />
              <Route path="ingredienti" element={<IngredientsPage />} />
              <Route path="magazzino" element={<StockPage />} />
              {/* vecchio indirizzo della pagina «Scorte» */}
              <Route path="scorte" element={<Navigate to="../magazzino" replace />} />
              <Route path="impostazioni" element={<SettingsPage />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
