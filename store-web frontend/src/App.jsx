import { AuthProvider } from "./context/AuthContext";
import AppToaster from "./components/common/AppToaster";
import AppRoutes from "./routes/AppRoutes";

export default function App() {
  return (
    <AuthProvider>
      <AppToaster />
      <AppRoutes />
    </AuthProvider>
  );
}
