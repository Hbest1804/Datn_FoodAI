import React, { useEffect, useRef } from 'react';

// Client ID OAuth "Web application" trong Google Cloud Console (giá trị công khai, không phải secret).
export const GOOGLE_CLIENT_ID: string = (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || '';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
/** Độ rộng nút Google (Google chỉ nhận 200–400px) */
const GIS_WIDTH = 400;
let gisPromise: Promise<void> | null = null;

/** Tải thư viện Google Identity Services một lần cho cả trang */
function loadGis(): Promise<void> {
  if ((window as any).google?.accounts?.id) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisPromise = null;
        reject(new Error('Không tải được thư viện đăng nhập Google.'));
      };
      document.head.appendChild(script);
    });
  }
  return gisPromise;
}

interface GoogleSignInButtonProps {
  /** Nhận ID token (JWT) Google cấp sau khi người dùng chọn tài khoản */
  onCredential: (idToken: string) => void;
  onError?: (message: string) => void;
  /** Mặt nút hiển thị cho người dùng (nút thật của Google nằm trong suốt phủ lên trên) */
  children: React.ReactNode;
}

/**
 * Nút "Đăng nhập bằng Google" do Google vẽ (Google Identity Services).
 * Cửa sổ chọn tài khoản chạy trên domain của web nên Google hiện "Tiếp tục tới <domain của web>",
 * không còn hiện xxx.supabase.co như luồng chuyển hướng qua Supabase.
 *
 * Khi trình duyệt đang đăng nhập Google, nút của Google tự đổi sang dạng cá nhân hoá (ảnh, tên, email)
 * và không có tuỳ chọn tắt. Vì vậy nút Google được làm trong suốt, phủ lên mặt nút tự thiết kế (children):
 * người dùng chỉ thấy "Đăng nhập bằng Google", bấm vào vẫn là bấm nút thật của Google.
 */
export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({ onCredential, onError, children }) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Giữ callback mới nhất mà không phải khởi tạo lại nút
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  onCredentialRef.current = onCredential;
  onErrorRef.current = onError;

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    // Nút Google rộng tối đa 400px: co giãn lớp trong suốt cho phủ kín mặt nút ở mọi độ rộng
    const fit = () => {
      const wrap = wrapperRef.current;
      const el = containerRef.current;
      if (!wrap || !el) return;
      const w = el.offsetWidth || GIS_WIDTH;
      const h = el.offsetHeight || 1;
      el.style.transform = `scale(${wrap.clientWidth / w}, ${wrap.clientHeight / h})`;
    };
    loadGis()
      .then(() => {
        const el = containerRef.current;
        const gid = (window as any).google?.accounts?.id;
        if (cancelled || !el || !gid) return;
        gid.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (resp: { credential?: string }) => {
            if (resp?.credential) onCredentialRef.current(resp.credential);
            else onErrorRef.current?.('Đăng nhập Google không thành công. Vui lòng thử lại.');
          },
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        el.innerHTML = '';
        gid.renderButton(el, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
          logo_alignment: 'center',
          locale: 'vi',
          width: GIS_WIDTH,
        });
        fit();
        // Iframe của Google tải xong mới có chiều cao thật
        setTimeout(fit, 300);
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(fit);
          if (wrapperRef.current) observer.observe(wrapperRef.current);
          observer.observe(el);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) onErrorRef.current?.(err.message);
      });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, []);

  return (
    <div ref={wrapperRef} className="group relative w-full overflow-hidden">
      {children}
      <div
        ref={containerRef}
        aria-hidden="true"
        className="absolute left-0 top-0 cursor-pointer"
        style={{ width: GIS_WIDTH, opacity: 0.0001, transformOrigin: '0 0' }}
      />
    </div>
  );
};
