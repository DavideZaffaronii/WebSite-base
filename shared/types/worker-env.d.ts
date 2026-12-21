/* eslint-disable */
// Generato da `yarn cf:types`
interface __BaseEnv_Env {
	MEDIA: R2Bucket;
	BURST_LIMITER: RateLimit;
	ASSETS: Fetcher;
	APP_ENV: string;
	EMAIL_PROVIDER: string;
	ALTCHA_HMAC_KEY: string;
	LOG_HMAC_KEY: string;
	BREVO_API_KEY?: string;
	LIMITER: DurableObjectNamespace<import('../../server/durable/limiter').Limiter>;
}
declare namespace Cloudflare {
	interface GlobalProps {
		durableNamespaces: "Limiter";
	}
	interface ProductionEnv {
		MEDIA: R2Bucket;
		BURST_LIMITER: RateLimit;
		ASSETS: Fetcher;
		APP_ENV: string;
		EMAIL_PROVIDER: string;
		ALTCHA_HMAC_KEY: string;
		LOG_HMAC_KEY: string;
		BREVO_API_KEY: string;
		LIMITER: DurableObjectNamespace<import('../../server/durable/limiter').Limiter>;
	}
	interface PreviewEnv {
		MEDIA: R2Bucket;
		BURST_LIMITER: RateLimit;
		ASSETS: Fetcher;
		APP_ENV: string;
		EMAIL_PROVIDER: string;
		ALTCHA_HMAC_KEY: string;
		LOG_HMAC_KEY: string;
		BREVO_API_KEY: string;
		LIMITER: DurableObjectNamespace<import('../../server/durable/limiter').Limiter>;
	}
	interface Env extends __BaseEnv_Env {}
}
interface Env extends __BaseEnv_Env {}
declare module "*.txt" {
	const value: string;
	export default value;
}
declare module "*.html" {
	const value: string;
	export default value;
}
declare module "*.sql" {
	const value: string;
	export default value;
}
declare module "*.bin" {
	const value: ArrayBuffer;
	export default value;
}
declare module "*.wasm" {
	const value: WebAssembly.Module;
	export default value;
}
declare module "*.wasm?module" {
	const value: WebAssembly.Module;
	export default value;
}
