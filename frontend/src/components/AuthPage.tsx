import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  UtensilsCrossed,
  Check,
  ShieldCheck,
  Eye,
  EyeOff,
  Mail,
  Lock,
  Sparkles,
  User,
  ArrowRight,
  Clock,
  Flame,
  AlertCircle,
  HelpCircle,
  Phone
} from 'lucide-react';
import { UserProfile } from '../types';
import { AuthScene3D, SceneDish } from './AuthScene3D';
import { GoogleSignInButton, GOOGLE_CLIENT_ID } from './GoogleSignInButton';
import { apiService } from '../api';
import type { ResetCredentials } from '../api/auth.api';

export type AuthPageType = 'login' | 'register' | 'forgot-password';

interface AuthPageProps {
  type: AuthPageType;
  /** Rời trang xác thực (quay lại trang trước đó hoặc trang chủ) */
  onClose: () => void;
  onSwitchType: (type: AuthPageType) => void;
  /** Đăng nhập / đăng ký thành công; App lo việc chuyển trang tiếp theo */
  onLoginSuccess: (user: Partial<UserProfile>) => void;
  /** Món ăn hiển thị trên vòng 3D ở panel trái */
  dishes?: SceneDish[];
  /** Token lấy từ liên kết /reset-password?token=... trong email → mở thẳng bước nhập mật khẩu mới */
  initialResetToken?: string;
}

// Lời giới thiệu trên panel 3D, mỗi trang một câu
const HERO_COPY: Record<AuthPageType, { title: string; body: string }> = {
  login: {
    title: 'Hôm nay nấu món gì?',
    body: 'Đăng nhập để ChefAI gợi ý món theo khẩu vị, nguyên liệu bạn đang có và những thứ bạn cần tránh.',
  },
  register: {
    title: 'Trăm món Việt, chọn theo khẩu vị của bạn.',
    body: 'Lưu khẩu vị và dị ứng một lần. Từ đó mỗi lần hỏi, ChefAI đều gợi ý đúng món bạn ăn được.',
  },
  'forgot-password': {
    title: 'Lấy lại tài khoản trong vài bước.',
    body: 'ChefAI gửi mã 6 số tới email của bạn. Mã dùng được trong 15 phút và chỉ một lần.',
  },
};

// Chỉ ghi nhớ email; mật khẩu do trình quản lý mật khẩu của trình duyệt lưu (không tự lưu mật khẩu vào localStorage)
const REMEMBER_EMAIL_KEY = 'culina_remember_email';
const OTP_LENGTH = 6;

function readRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

function saveRememberedEmail(value: string | null): void {
  try {
    if (value) localStorage.setItem(REMEMBER_EMAIL_KEY, value);
    else localStorage.removeItem(REMEMBER_EMAIL_KEY);
  } catch {
    // Trình duyệt chặn lưu trữ thì bỏ qua
  }
}

// Biểu tượng chữ G nhiều màu của Google (lucide-react không có biểu tượng thương hiệu)
const GoogleIcon: React.FC = () => (
  <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

type FieldErrors = Partial<Record<'display_name' | 'email' | 'password' | 'confirm_password', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEAK_PASSWORD_MSG = 'Mật khẩu tối thiểu 8 ký tự, gồm chữ hoa, chữ thường và chữ số.';
const isStrongPassword = (p: string) => p.length >= 8 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

/** Lấy lỗi theo trường từ ApiError (422 VALIDATION_ERROR có details, 409 EMAIL_ALREADY_EXISTS). */
function fieldErrorsFromApi(err: any): FieldErrors {
  const out: FieldErrors = {};
  if (Array.isArray(err?.details)) {
    for (const d of err.details) {
      if (d?.field && d?.message && !(d.field in out)) (out as any)[d.field] = d.message;
    }
  }
  if (err?.code === 'EMAIL_ALREADY_EXISTS' && !out.email) out.email = err.message;
  return out;
}

const inputClass = (hasError: boolean, padding: string) =>
  `w-full ${padding} py-2.5 border rounded-xl text-xs font-medium outline-none transition-all ${
    hasError
      ? 'bg-red-50/60 border-red-400 focus:bg-white focus:border-red-500'
      : 'bg-slate-50 border-slate-200 focus:bg-white focus:border-orange-500'
  }`;

const FieldError: React.FC<{ id: string; message?: string }> = ({ id, message }) =>
  message ? (
    <p id={id} role="alert" className="mt-1 text-[11px] font-medium text-red-600 flex items-start gap-1">
      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
      {message}
    </p>
  ) : null;

export const AuthPage: React.FC<AuthPageProps> = ({
  type,
  onClose,
  onSwitchType,
  onLoginSuccess,
  initialResetToken,
  dishes = [],
}) => {
  // Common states
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);
  const [regConfirm, setRegConfirm] = useState('');
  const [email, setEmail] = useState(readRememberedEmail);
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedEmail()));
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  // Lỗi theo từng trường của form đăng nhập / đăng ký (khóa trùng tên field backend trả về trong error.details)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const clearFieldError = (field: keyof FieldErrors) =>
    setFieldErrors(prev => (prev[field] ? { ...prev, [field]: undefined } : prev));

  useEffect(() => {
    setFieldErrors({});
  }, [type]);

  // Register taste questionnaire states
  // Chế độ ăn lấy từ CSDL (GET /meta/filters); mặc định không chọn, bấm lại để bỏ chọn
  const [dietOptions, setDietOptions] = useState<Array<{ id: number; name: string }>>([]);
  const [selectedDietId, setSelectedDietId] = useState<number | null>(null);
  useEffect(() => {
    if (type !== 'register' || dietOptions.length > 0) return;
    let active = true;
    apiService.meta.getFilters()
      .then(f => { if (active) setDietOptions((f?.diet_types || []).map(d => ({ id: d.id, name: d.name }))); })
      .catch(() => {});
    return () => { active = false; };
  }, [type, dietOptions.length]);

  // Forgot password states: 1 nhập email → 2 nhập mã xác thực → 3 đặt mật khẩu mới → 4 hoàn tất
  const [forgotStep, setForgotStep] = useState<1 | 2 | 3 | 4>(1);
  const [forgotEmail, setForgotEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  // Token dài lấy từ liên kết trong email; khi có thì dùng thay cho email + mã
  const [linkToken, setLinkToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const resetCredentials = (): ResetCredentials =>
    linkToken ? { token: linkToken } : { email: forgotEmail.trim(), code: otpCode };

  const verifyCode = async (credentials: ResetCredentials) => {
    setErrorMessage('');
    setSuccessMessage('');
    setLoading(true);
    try {
      await apiService.auth.verifyResetToken(credentials);
      setForgotStep(3);
    } catch (err: any) {
      setErrorMessage(err.message || 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
      // Liên kết hỏng thì quay về bước nhập email để yêu cầu mã mới
      if ('token' in credentials) {
        setLinkToken('');
        setForgotStep(1);
      } else {
        setForgotStep(2);
      }
    } finally {
      setLoading(false);
    }
  };

  // Mở từ liên kết trong email: kiểm tra token trong liên kết luôn
  useEffect(() => {
    if (!initialResetToken) return;
    const token = initialResetToken.trim();
    setLinkToken(token);
    setForgotStep(2);
    verifyCode({ token });
  }, [initialResetToken]);

  const handleGoogleLogin = () => {
    setErrorMessage('');
    setLoading(true);
    apiService.auth.startGoogleLogin();
  };

  // Nút Google (GIS) trả ID token → máy chủ đổi lấy phiên Supabase
  const handleGoogleCredential = async (idToken: string) => {
    setErrorMessage('');
    setLoading(true);
    try {
      const { user } = await apiService.auth.loginWithGoogleIdToken(idToken);
      onLoginSuccess({
        id: user.id,
        name: user.display_name || user.email.split('@')[0],
        email: user.email,
        ...(user.avatar_url ? { avatar: user.avatar_url, avatar_url: user.avatar_url } : {}),
        role: user.role,
        joinedDate: user.created_at ? new Date(user.created_at).toLocaleDateString('vi-VN') : '',
      } as Partial<UserProfile>);
    } catch (err: any) {
      setErrorMessage(err.message || 'Đăng nhập Google không thành công. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    const errs: FieldErrors = {};
    if (!email.trim()) errs.email = 'Vui lòng nhập email.';
    else if (!EMAIL_RE.test(email.trim())) errs.email = 'Email không đúng định dạng.';
    if (!password) errs.password = 'Vui lòng nhập mật khẩu.';
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setLoading(true);

    try {
      const data = await apiService.auth.login(email.trim(), password);
      saveRememberedEmail(rememberMe ? email.trim() : null);
      const user = data.user;
      onLoginSuccess({
        id: user.id,
        name: user.display_name || user.email.split('@')[0],
        email: user.email,
        ...(user.avatar_url ? { avatar: user.avatar_url, avatar_url: user.avatar_url } : {}),
        role: user.role,
        roleLabel: user.role === 'admin' ? 'Quản trị viên' : 'Đầu bếp tại gia',
        isPro: true,
      });
    } catch (err: any) {
      console.error('Login error:', err);
      const apiFieldErrors = fieldErrorsFromApi(err);
      if (Object.keys(apiFieldErrors).length > 0) setFieldErrors(apiFieldErrors);
      else setErrorMessage(err.message || 'Đăng nhập không thành công. Vui lòng kiểm tra lại email và mật khẩu.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    // Cùng quy tắc với backend (authController: validateRegister)
    const errs: FieldErrors = {};
    if (!name.trim()) errs.display_name = 'Vui lòng nhập tên hiển thị.';
    else if (name.trim().length > 100) errs.display_name = 'Tên hiển thị tối đa 100 ký tự.';
    if (!email.trim()) errs.email = 'Vui lòng nhập email.';
    else if (!EMAIL_RE.test(email.trim())) errs.email = 'Email không đúng định dạng.';
    if (!isStrongPassword(password)) errs.password = WEAK_PASSWORD_MSG;
    if (!regConfirm) errs.confirm_password = 'Vui lòng nhập lại mật khẩu.';
    else if (password !== regConfirm) errs.confirm_password = 'Mật khẩu xác nhận không khớp.';
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setLoading(true);

    try {
      const data = await apiService.auth.register({
        email: email.trim(),
        password,
        confirmPassword: regConfirm,
        displayName: name.trim(),
      });
      const user = data.user;
      // Lưu chế độ ăn đã chọn vào hồ sơ khẩu vị trước khi vào trang (trang chủ đọc hồ sơ ngay sau đó).
      // Lưu lỗi vẫn cho vào tài khoản: người dùng chỉnh lại ở trang Hồ sơ khẩu vị.
      const chosenDiet = dietOptions.find(d => d.id === selectedDietId);
      if (chosenDiet && data.accessToken) {
        await apiService.me.patchTasteProfile({ diet_type_ids: [chosenDiet.id] }).catch(err => {
          console.warn('Không lưu được chế độ ăn khi đăng ký:', err);
        });
      }
      onLoginSuccess({
        id: user.id,
        name: user.display_name || name.trim(),
        email: user.email,
        role: 'user',
        roleLabel: 'Đầu bếp tại gia',
        isPro: true,
        dietPreference: chosenDiet?.name || '',
        allergiesHardLock: [],
      });
    } catch (err: any) {
      console.error('Register error:', err);
      const apiFieldErrors = fieldErrorsFromApi(err);
      if (Object.keys(apiFieldErrors).length > 0) setFieldErrors(apiFieldErrors);
      else setErrorMessage(err.message || 'Đăng ký tài khoản không thành công. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setErrorMessage('Vui lòng nhập địa chỉ email.');
      return;
    }
    setErrorMessage('');
    setLoading(true);
    try {
      const res = await apiService.auth.forgotPassword(forgotEmail.trim());
      setSuccessMessage(res.message);
      setOtpCode('');
      setForgotStep(2);
    } catch (err: any) {
      setErrorMessage(err.message || 'Không thể gửi yêu cầu đặt lại mật khẩu.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (otpCode.length !== OTP_LENGTH) {
      setErrorMessage(`Vui lòng nhập đủ ${OTP_LENGTH} số của mã xác thực.`);
      return;
    }
    setLinkToken('');
    verifyCode({ email: forgotEmail.trim(), code: otpCode });
  };

  const handleOtpChange = (index: number, value: string) => {
    const digits = value.replace(/\D/g, '');
    if (!digits) {
      setOtpCode(otpCode.slice(0, index) + otpCode.slice(index + 1));
      return;
    }
    // Hỗ trợ dán cả mã 6 số vào một ô
    const next = (otpCode.slice(0, index) + digits).slice(0, OTP_LENGTH);
    setOtpCode(next);
    otpRefs.current[Math.min(next.length, OTP_LENGTH - 1)]?.focus();
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpCode[index] && index > 0) {
      setOtpCode(otpCode.slice(0, index - 1));
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleResendCode = async () => {
    if (!forgotEmail.trim()) {
      setForgotStep(1);
      return;
    }
    setErrorMessage('');
    setLoading(true);
    try {
      const res = await apiService.auth.forgotPassword(forgotEmail.trim());
      setSuccessMessage(res.message);
      setOtpCode('');
    } catch (err: any) {
      setErrorMessage(err.message || 'Không thể gửi lại mã xác thực.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setErrorMessage('Mật khẩu mới phải có ít nhất 8 ký tự, gồm chữ hoa, chữ thường và chữ số.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('Mật khẩu xác nhận không khớp.');
      return;
    }
    setErrorMessage('');
    setLoading(true);
    try {
      const res = await apiService.auth.resetPassword({
        ...resetCredentials(),
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setSuccessMessage(res.message);
      setOtpCode('');
      setLinkToken('');
      setNewPassword('');
      setConfirmPassword('');
      setForgotStep(4);
    } catch (err: any) {
      // Mã hết hạn trong lúc nhập mật khẩu → quay lại bước nhập mã (hoặc yêu cầu mã mới nếu đi từ liên kết)
      if (err.code === 'INVALID_OR_EXPIRED_TOKEN') {
        setForgotStep(linkToken ? 1 : 2);
        setLinkToken('');
      }
      setErrorMessage(err.message || 'Không thể đặt lại mật khẩu. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full bg-white flex flex-col md:flex-row">
      {/* Điện thoại: dải cam phía trên có vòng món 3D thu nhỏ */}
      <div className="md:hidden relative h-[230px] overflow-hidden bg-[#F25C05] auth-hero-bg">
        <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-5 py-4">
          <span className="font-display font-extrabold text-white text-lg">Chef AI</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/25 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại
          </button>
        </div>
        <div className="absolute inset-0 top-8">
          <AuthScene3D dishes={dishes} compact />
        </div>
      </div>

      {/* Máy tính: panel cam bên trái với vòng món 3D */}
      <aside className="hidden md:flex md:w-5/12 xl:w-1/2 md:sticky md:top-0 md:h-screen flex-col overflow-hidden bg-[#F25C05] auth-hero-bg text-white">
        <div className="px-10 lg:px-14 pt-10 flex items-center gap-2.5">
          <span className="font-display font-extrabold text-xl tracking-tight">Chef AI</span>
          <span className="text-sm text-white/70">Trợ lý ẩm thực Việt</span>
        </div>
        <div className="flex-1 min-h-0">
          <AuthScene3D dishes={dishes} />
        </div>
        <div key={type} className="auth-hero-in px-10 lg:px-14 pb-12 max-w-xl">
          <h2 className="font-display font-extrabold text-4xl lg:text-5xl leading-[1.05] tracking-tight text-white text-balance">
            {HERO_COPY[type].title}
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-white/80 max-w-md">{HERO_COPY[type].body}</p>
        </div>
      </aside>

      {/* Máy tính: nút quay lại ở góc trên bên phải */}
      <button
        type="button"
        onClick={onClose}
        className="hidden md:inline-flex absolute top-6 right-8 z-10 items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-slate-600 hover:text-orange-600 hover:bg-orange-50 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Quay lại
      </button>

        {/* ===================== LOGIN PAGE ===================== */}
        {type === 'login' && (
          <>
            {/* Right Column: Form */}
            <div className="flex-1 md:min-h-screen flex flex-col md:justify-center px-5 py-8 sm:px-10 md:py-16 lg:px-16">
              <div className="w-full max-w-xl mx-auto auth-form-in">
              <div className="flex items-start justify-between gap-3 pb-6">
                <div>
                  <h3 className="text-xl font-black text-slate-900">Đăng nhập tài khoản</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Tiếp tục hành trình nấu ngon và lành cùng Bếp trưởng Chef AI.
                  </p>
                </div>
                <div className="flex shrink-0 whitespace-nowrap bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                  <button className="px-3 py-1.5 rounded-lg bg-white shadow-xs text-orange-600">
                    Đăng nhập
                  </button>
                  <button
                    onClick={() => onSwitchType('register')}
                    className="px-3 py-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Đăng ký
                  </button>
                </div>
              </div>

              {errorMessage && (
                <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-bold text-slate-700">EMAIL TÀI KHOẢN</label>
                  </div>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type="email"
                      name="email"
                      id="login-email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }}
                      required
                      placeholder="ten@vidu.com"
                      aria-invalid={!!fieldErrors.email}
                      aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                      className={inputClass(!!fieldErrors.email, 'pl-10 pr-4')}
                    />
                  </div>
                  <FieldError id="login-email-error" message={fieldErrors.email} />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-bold text-slate-700">MẬT KHẨU</label>
                    <button
                      type="button"
                      onClick={() => onSwitchType('forgot-password')}
                      className="text-[11px] font-bold text-orange-600 hover:underline cursor-pointer"
                    >
                      Quên mật khẩu?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      id="login-password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }}
                      required
                      placeholder="Nhập mật khẩu"
                      aria-invalid={!!fieldErrors.password}
                      aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                      className={inputClass(!!fieldErrors.password, 'pl-10 pr-10')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <FieldError id="login-password-error" message={fieldErrors.password} />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="remember-login"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded text-orange-500 focus:ring-orange-500"
                  />
                  <label htmlFor="remember-login" className="text-[11px] font-semibold text-slate-600 cursor-pointer">
                    Ghi nhớ đăng nhập
                  </label>
                </div>

                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id="terms-login"
                    defaultChecked
                    className="mt-0.5 rounded text-orange-500 focus:ring-orange-500"
                  />
                  <label htmlFor="terms-login" className="text-[11px] text-slate-500 leading-tight">
                    Tôi đồng ý với <span className="font-semibold text-slate-700 underline">Điều khoản dịch vụ</span> và <span className="font-semibold text-slate-700 underline">Chính sách bảo mật khẩu vị</span> của ChefAI.
                  </label>
                </div>

                <button
                  type="submit"
                  className="w-full py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  Đăng nhập
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <div className="flex items-center gap-3 my-4 text-[11px] text-slate-400">
                <div className="flex-1 h-px bg-slate-200" />
                hoặc
                <div className="flex-1 h-px bg-slate-200" />
              </div>
              {GOOGLE_CLIENT_ID ? (
                <GoogleSignInButton onCredential={handleGoogleCredential} onError={setErrorMessage}>
                  <div className="w-full h-11 bg-white border border-slate-200 group-hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2">
                    <GoogleIcon />
                    Đăng nhập bằng Google
                  </div>
                </GoogleSignInButton>
              ) : (
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="w-full py-2.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <GoogleIcon />
                  Đăng nhập bằng Google
                </button>
              )}

              <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500">Chưa có tài khoản?</span>
                <button
                  onClick={() => onSwitchType('register')}
                  className="font-bold text-orange-600 hover:underline cursor-pointer"
                >
                  Tạo tài khoản mới ngay
                </button>
              </div>
              </div>
            </div>
          </>
        )}

        {/* ===================== REGISTER PAGE ===================== */}
        {type === 'register' && (
          <>
            {/* Right Column: Register Form with Initial Taste Profile Step 1/2 */}
            <div className="flex-1 md:min-h-screen flex flex-col md:justify-center px-5 py-8 sm:px-10 md:py-16 lg:px-16">
              <div className="w-full max-w-xl mx-auto auth-form-in">
              <div className="flex items-center justify-between pb-4">
                <div>
                  <h3 className="text-xl font-black text-slate-900">Đăng ký tài khoản mới</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Khởi tạo hồ sơ vị giác độc bản và nhận thực đơn thông minh.
                  </p>
                </div>
                <button
                  onClick={() => onSwitchType('login')}
                  className="text-xs font-bold text-orange-600 hover:underline cursor-pointer"
                >
                  Đăng nhập ngay
                </button>
              </div>

              {errorMessage && (
                <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleRegisterSubmit} noValidate className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">HỌ VÀ TÊN</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => { setName(e.target.value); clearFieldError('display_name'); }}
                      required
                      placeholder="Nguyễn Văn A"
                      aria-invalid={!!fieldErrors.display_name}
                      aria-describedby={fieldErrors.display_name ? 'reg-name-error' : undefined}
                      className={inputClass(!!fieldErrors.display_name, 'pl-10 pr-4')}
                    />
                  </div>
                  <FieldError id="reg-name-error" message={fieldErrors.display_name} />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">EMAIL CỦA BẠN</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }}
                      required
                      placeholder="ban@gmail.com"
                      aria-invalid={!!fieldErrors.email}
                      aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
                      className={inputClass(!!fieldErrors.email, 'pl-10 pr-4')}
                    />
                  </div>
                  <FieldError id="reg-email-error" message={fieldErrors.email} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">MẬT KHẨU</label>
                    <div className="relative">
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }}
                        required
                        placeholder="Tối thiểu 8 ký tự"
                        aria-invalid={!!fieldErrors.password}
                        aria-describedby={fieldErrors.password ? 'reg-password-error' : undefined}
                        className={inputClass(!!fieldErrors.password, 'pl-3 pr-10')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword(!showRegPassword)}
                        aria-label={showRegPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600"
                      >
                        {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <FieldError id="reg-password-error" message={fieldErrors.password} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">XÁC NHẬN MẬT KHẨU</label>
                    <div className="relative">
                      <input
                        type={showRegConfirm ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={regConfirm}
                        onChange={(e) => { setRegConfirm(e.target.value); clearFieldError('confirm_password'); }}
                        required
                        placeholder="Nhập lại mật khẩu"
                        aria-invalid={!!fieldErrors.confirm_password}
                        aria-describedby={fieldErrors.confirm_password ? 'reg-confirm-error' : undefined}
                        className={inputClass(!!fieldErrors.confirm_password, 'pl-3 pr-10')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegConfirm(!showRegConfirm)}
                        aria-label={showRegConfirm ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600"
                      >
                        {showRegConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <FieldError id="reg-confirm-error" message={fieldErrors.confirm_password} />
                  </div>
                </div>

                {/* Step 1/2: Taste Profile Onboarding Quick Module */}
                <div className="p-4 bg-orange-50/70 rounded-2xl border border-orange-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-orange-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-orange-500 text-white flex items-center justify-center text-[10px] font-bold">1</span>
                      Khởi tạo khẩu vị ban đầu (Bước 1/2)
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">Tùy biến sau</span>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1.5">CHẾ ĐỘ ĂN ƯU TIÊN CỦA BẠN:</label>
                    <div className="flex flex-wrap gap-1.5">
                      {dietOptions.map(diet => (
                        <button
                          key={diet.id}
                          type="button"
                          aria-pressed={selectedDietId === diet.id}
                          onClick={() => setSelectedDietId(prev => (prev === diet.id ? null : diet.id))}
                          className={`text-xs px-2.5 py-1 rounded-lg border font-medium transition-all cursor-pointer ${selectedDietId === diet.id
                              ? 'bg-orange-500 text-white border-orange-500 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                        >
                          {diet.name}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Không bắt buộc. Bấm lại để bỏ chọn; có thể đổi sau ở trang Hồ sơ khẩu vị.
                    </p>
                  </div>

                </div>

                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id="terms-register"
                    defaultChecked
                    className="mt-0.5 rounded text-orange-500 focus:ring-orange-500"
                  />
                  <label htmlFor="terms-register" className="text-[11px] text-slate-500 leading-tight">
                    Tôi đồng ý với Điều khoản dịch vụ và Chính sách bảo mật dữ liệu ẩm thực của Chef AI. Tôi hiểu AI không thay thế chỉ định y khoa.
                  </label>
                </div>

                <button
                  type="submit"
                  className="w-full py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  Tạo tài khoản
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
              </div>
            </div>
          </>
        )}

        {/* ===================== FORGOT PASSWORD PAGE ===================== */}
        {type === 'forgot-password' && (
          <>
            {/* Right Column: 3 Steps Recovery Wizard */}
            <div className="flex-1 md:min-h-screen flex flex-col md:justify-center px-5 py-8 sm:px-10 md:py-16 lg:px-16">
              <div className="w-full max-w-xl mx-auto auth-form-in">
              <div className="flex items-center justify-between pb-6">
                <button
                  onClick={() => onSwitchType('login')}
                  className="text-xs font-bold text-slate-600 hover:text-orange-600 cursor-pointer"
                >
                  ← Quay lại Đăng nhập
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600">VN</span>
                </div>
              </div>

              {/* 4 Step Breadcrumb */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-6 border-b border-slate-100 mb-6">
                {['Nhập email', 'Nhập mã', 'Mật khẩu mới', 'Hoàn tất'].map((label, i) => (
                  <React.Fragment key={label}>
                    {i > 0 && <span className="text-slate-300">/</span>}
                    <div className={`flex items-center gap-1.5 text-xs font-bold ${forgotStep >= i + 1 ? 'text-orange-600' : 'text-slate-400'}`}>
                      <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${forgotStep >= i + 1 ? 'bg-orange-500 text-white' : 'bg-slate-200'}`}>{i + 1}</span>
                      {label}
                    </div>
                  </React.Fragment>
                ))}
              </div>

              {errorMessage && (
                <div className="p-3 mb-4 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {successMessage && (
                <div className="p-3 mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{successMessage}</span>
                </div>
              )}

              {/* Step 1: Nhập email */}
              {forgotStep === 1 && (
                <form onSubmit={handleForgotPasswordRequest} className="space-y-4">
                  <div>
                    <h4 className="text-lg font-black text-slate-900">Quên mật khẩu?</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Nhập địa chỉ email đã đăng ký. Hệ thống sẽ tạo liên kết hoặc mã đặt lại mật khẩu gửi tới email của bạn.
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">EMAIL TÀI KHOẢN *</label>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="ten@vidu.com"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-orange-500 rounded-xl text-xs font-medium outline-none transition-all"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {loading ? 'Đang gửi...' : 'Gửi yêu cầu đặt lại mật khẩu'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {/* Step 2: Nhập mã xác thực gửi qua email */}
              {forgotStep === 2 && (
                <form onSubmit={handleVerifyCodeSubmit} className="space-y-4">
                  <div>
                    <h4 className="text-lg font-black text-slate-900">Nhập mã xác thực</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Nhập mã {OTP_LENGTH} số đã gửi tới email{forgotEmail ? <> <span className="font-bold text-slate-700">{forgotEmail}</span></> : ' của bạn'}. Mã có hiệu lực trong 15 phút và chỉ dùng được một lần.
                    </p>
                  </div>

                  <div className="flex justify-center gap-2">
                    {Array.from({ length: OTP_LENGTH }, (_, i) => (
                      <input
                        key={i}
                        ref={(el) => { otpRefs.current[i] = el; }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={i === 0 ? 'one-time-code' : 'off'}
                        maxLength={OTP_LENGTH}
                        value={otpCode[i] ?? ''}
                        onChange={(e) => handleOtpChange(i, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(i, e)}
                        onFocus={(e) => e.target.select()}
                        autoFocus={i === 0}
                        aria-label={`Số thứ ${i + 1} của mã xác thực`}
                        className="w-11 h-12 text-center text-lg font-black font-mono bg-slate-50 border border-slate-200 focus:bg-white focus:border-orange-500 rounded-xl outline-none transition-all"
                      />
                    ))}
                  </div>

                  <div className="text-center text-[11px] text-slate-500">
                    Chưa nhận được mã?{' '}
                    <button
                      type="button"
                      onClick={handleResendCode}
                      disabled={loading}
                      className="font-bold text-orange-600 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {forgotEmail ? 'Gửi lại mã' : 'Yêu cầu mã mới'}
                    </button>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => { setForgotStep(1); setErrorMessage(''); setSuccessMessage(''); }}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Quay lại
                    </button>
                    <button
                      type="submit"
                      disabled={loading || otpCode.length !== OTP_LENGTH}
                      className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {loading ? 'Đang kiểm tra...' : 'Xác nhận mã'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}

              {/* Step 3: Đặt mật khẩu mới (chỉ hiện sau khi mã hợp lệ) */}
              {forgotStep === 3 && (
                <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
                  <div>
                    <h4 className="text-lg font-black text-slate-900">Đặt mật khẩu mới</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Mã xác thực hợp lệ. Vui lòng nhập mật khẩu mới cho tài khoản{forgotEmail ? ` ${forgotEmail}` : ''}.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">MẬT KHẨU MỚI *</label>
                      <input
                        type="password"
                        required
                        autoFocus
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Tối thiểu 8 ký tự"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-orange-500 rounded-xl text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">XÁC NHẬN MẬT KHẨU *</label>
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Nhập lại mật khẩu mới"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 focus:bg-white focus:border-orange-500 rounded-xl text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="text-[10px] text-slate-500 flex flex-wrap gap-2">
                    <span className="text-emerald-700">✓ Ít nhất 8 ký tự</span>
                    <span className="text-emerald-700">✓ Có chữ hoa, thường & số</span>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => { setForgotStep(2); setErrorMessage(''); }}
                      className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Quay lại
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {loading ? 'Đang xác thực...' : 'Xác nhận đổi mật khẩu'}
                      <Check className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}

              {/* Step 4: Hoàn tất */}
              {forgotStep === 4 && (
                <div className="text-center py-6 space-y-4">
                  <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                    <Check className="w-7 h-7" />
                  </div>
                  <div>
                    <h4 className="text-lg font-black text-slate-900">Đặt lại mật khẩu thành công!</h4>
                    <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                      Mật khẩu mới đã được cập nhật thành công. Bạn có thể sử dụng mật khẩu mới để đăng nhập ngay bây giờ.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (forgotEmail.trim()) setEmail(forgotEmail.trim());
                      setPassword('');
                      setSuccessMessage('');
                      onSwitchType('login');
                      setForgotStep(1);
                    }}
                    className="px-8 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md shadow-orange-500/20 transition-all cursor-pointer inline-flex items-center gap-1.5"
                  >
                    Đăng nhập ngay
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
              </div>
            </div>
          </>
        )}
    </div>
  );
};
