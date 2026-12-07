import { Redirect } from 'expo-router';

/** Google sign-in returns to teamhome://auth-callback; the sign-in screen finishes it. */
export default function AuthCallback() {
  return <Redirect href="/" />;
}
