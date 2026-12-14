// why: self-signed stand-ins for Fulcio certificates, made with openssl for version 1.2.3; the verifier reads who built a package from a certificate npm already verified, so the chain does not matter here
const RELEASE_CERTIFICATE =
  "MIICGzCCAcKgAwIBAgIUG+A27pX9aA7XU7sZW5lQ1I9At2wwCgYIKoZIzj0EAwIwDzENMAsGA1UECgwEdGVzdDAeFw0yNjEyMTMyMzU5MDlaFw0zNjEyMTAyMzU5MDlaMA8xDTALBgNVBAoMBHRlc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQIRV0gDyzi4lgHu2eOqGHe2xXz8QX3/V/+tLjNf5wVM7zCf0IdQhS7mlTGFdqpGzdOtSZMBDK75TRaxjle5Xu3o4H7MIH4MB0GA1UdDgQWBBR5MoczIE+xq4pI/3yrUHU+NQbFHzAfBgNVHSMEGDAWgBR5MoczIE+xq4pI/3yrUHU+NQbFHzAPBgNVHRMBAf8EBTADAQH/MGgGA1UdEQRhMF+GXWh0dHBzOi8vZ2l0aHViLmNvbS90aGlhZ29jYWphZGV2L2ZsZXgtcGF0Y2hiYXkvLmdpdGh1Yi93b3JrZmxvd3MvcmVsZWFzZS55bWxAcmVmcy90YWdzL3YxLjIuMzA7BgorBgEEAYO/MAEIBC0MK2h0dHBzOi8vdG9rZW4uYWN0aW9ucy5naXRodWJ1c2VyY29udGVudC5jb20wCgYIKoZIzj0EAwIDRwAwRAIgMGk/1431/U9Jx6lt7gyHJj4ChCu2xLGoAsoqcgji9lsCIHvu31Ou97fAXfC32dn8syiEWC1cKbH6Uj/Ft0j7OjYc";
// why: the older Fulcio issuer extension (1.3.6.1.4.1.57264.1.1), raw text marked critical
const LEGACY_ISSUER_CERTIFICATE =
  "MIICHjCCAcOgAwIBAgIUUrn+Btd1lRBs5/Ae193Y63maBVMwCgYIKoZIzj0EAwIwDzENMAsGA1UECgwEdGVzdDAeFw0yNjEyMTMyMzU5MDlaFw0zNjEyMTAyMzU5MDlaMA8xDTALBgNVBAoMBHRlc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQIRV0gDyzi4lgHu2eOqGHe2xXz8QX3/V/+tLjNf5wVM7zCf0IdQhS7mlTGFdqpGzdOtSZMBDK75TRaxjle5Xu3o4H8MIH5MB0GA1UdDgQWBBR5MoczIE+xq4pI/3yrUHU+NQbFHzAfBgNVHSMEGDAWgBR5MoczIE+xq4pI/3yrUHU+NQbFHzAPBgNVHRMBAf8EBTADAQH/MGgGA1UdEQRhMF+GXWh0dHBzOi8vZ2l0aHViLmNvbS90aGlhZ29jYWphZGV2L2ZsZXgtcGF0Y2hiYXkvLmdpdGh1Yi93b3JrZmxvd3MvcmVsZWFzZS55bWxAcmVmcy90YWdzL3YxLjIuMzA8BgorBgEEAYO/MAEBAQH/BCtodHRwczovL3Rva2VuLmFjdGlvbnMuZ2l0aHVidXNlcmNvbnRlbnQuY29tMAoGCCqGSM49BAMCA0kAMEYCIQCDrXsQmjdIrjVCCD+NLnLR2O+lOLTVd0ikOeCwwhhTVwIhAMwrqpdsUui2u7xsp+0zGODW9vw9a4B3eaeSlX2EDEFs";
// why: same workflow path and tag, another repository, as a fork would build it
const FORK_CERTIFICATE =
  "MIICFzCCAbygAwIBAgIUbouT53e7E7mDkKlMxWRtXUZFiR4wCgYIKoZIzj0EAwIwDzENMAsGA1UECgwEdGVzdDAeFw0yNjEyMTMyMzU5MDlaFw0zNjEyMTAyMzU5MDlaMA8xDTALBgNVBAoMBHRlc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQIRV0gDyzi4lgHu2eOqGHe2xXz8QX3/V/+tLjNf5wVM7zCf0IdQhS7mlTGFdqpGzdOtSZMBDK75TRaxjle5Xu3o4H1MIHyMB0GA1UdDgQWBBR5MoczIE+xq4pI/3yrUHU+NQbFHzAfBgNVHSMEGDAWgBR5MoczIE+xq4pI/3yrUHU+NQbFHzAPBgNVHRMBAf8EBTADAQH/MGIGA1UdEQRbMFmGV2h0dHBzOi8vZ2l0aHViLmNvbS9zb21lb25lL2ZsZXgtcGF0Y2hiYXkvLmdpdGh1Yi93b3JrZmxvd3MvcmVsZWFzZS55bWxAcmVmcy90YWdzL3YxLjIuMzA7BgorBgEEAYO/MAEIBC0MK2h0dHBzOi8vdG9rZW4uYWN0aW9ucy5naXRodWJ1c2VyY29udGVudC5jb20wCgYIKoZIzj0EAwIDSQAwRgIhAN9RTT3ovTkK20cuZXRFRtk3PnaAsLKGAEfcEGignAaiAiEAm2nGMkI2nE24e5dS79dPnetxRAj16bgoEu7Ep9CiH7w=";
const OTHER_ISSUER_CERTIFICATE =
  "MIICAjCCAamgAwIBAgIUaPqMXSRiwDKwbxdFRIbO1leyYtMwCgYIKoZIzj0EAwIwDzENMAsGA1UECgwEdGVzdDAeFw0yNjEyMTMyMzU5MDlaFw0zNjEyMTAyMzU5MDlaMA8xDTALBgNVBAoMBHRlc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQIRV0gDyzi4lgHu2eOqGHe2xXz8QX3/V/+tLjNf5wVM7zCf0IdQhS7mlTGFdqpGzdOtSZMBDK75TRaxjle5Xu3o4HiMIHfMB0GA1UdDgQWBBR5MoczIE+xq4pI/3yrUHU+NQbFHzAfBgNVHSMEGDAWgBR5MoczIE+xq4pI/3yrUHU+NQbFHzAPBgNVHRMBAf8EBTADAQH/MGgGA1UdEQRhMF+GXWh0dHBzOi8vZ2l0aHViLmNvbS90aGlhZ29jYWphZGV2L2ZsZXgtcGF0Y2hiYXkvLmdpdGh1Yi93b3JrZmxvd3MvcmVsZWFzZS55bWxAcmVmcy90YWdzL3YxLjIuMzAiBgorBgEEAYO/MAEIBBQMEmh0dHBzOi8vZ2l0bGFiLmNvbTAKBggqhkjOPQQDAgNHADBEAiA51rKHSrRPY1TJR2ZWTNhBawJ0j1EGsFMoItsJj71wTAIgEz4LJ/Fv++xFl3i4nO10AhdAMezbgRfCkD/TEP701WM=";

const SLSA_PREDICATE = "https://slsa.dev/provenance/v1";
const PUBLISH_PREDICATE = "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";

type AuditList = "verified" | "missing" | "invalid";

// why: the shape of npm audit signatures --json --include-attestations, cut to the fields the verifier reads
function composeAuditReport(list: AuditList, version: string, certificate?: string): string {
  const bundles =
    certificate === undefined
      ? [{ predicateType: PUBLISH_PREDICATE, bundle: { verificationMaterial: { publicKey: {} } } }]
      : [
          { predicateType: PUBLISH_PREDICATE, bundle: { verificationMaterial: { publicKey: {} } } },
          {
            predicateType: SLSA_PREDICATE,
            bundle: { verificationMaterial: { certificate: { rawBytes: certificate } } },
          },
        ];
  const entry = { name: "flex-patchbay", version, attestationBundles: bundles };
  const report = { invalid: [], missing: [], verified: [], [list]: [entry] };
  const text = JSON.stringify(report);

  return text;
}

export {
  composeAuditReport,
  FORK_CERTIFICATE,
  LEGACY_ISSUER_CERTIFICATE,
  OTHER_ISSUER_CERTIFICATE,
  RELEASE_CERTIFICATE,
};
