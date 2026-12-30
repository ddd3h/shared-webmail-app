import { connection, NextResponse } from 'next/server';
import { SSO_SCOPES, ssoIssuer } from '@/lib/sso';

// GET /.well-known/openid-configuration - where everything is; an in-house app needs only this address, its client_id and its secret (docs/40)
export async function GET() {
  await connection(); // the address of the app is a setting of the server, not of the build
  const issuer = ssoIssuer();
  return NextResponse.json({
    issuer,
    authorization_endpoint: `${issuer}/sso/authorize`,
    token_endpoint: `${issuer}/api/sso/token`,
    userinfo_endpoint: `${issuer}/api/sso/userinfo`,
    jwks_uri: `${issuer}/api/sso/jwks`,
    scopes_supported: SSO_SCOPES,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    prompt_values_supported: ['none', 'login'],
    claims_supported: ['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'nonce', 'sid', 'name', 'email', 'departments'],
    authorization_response_iss_parameter_supported: true,
    backchannel_logout_supported: true,
    backchannel_logout_session_supported: true,
    request_parameter_supported: false,
    request_uri_parameter_supported: false,
  }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
