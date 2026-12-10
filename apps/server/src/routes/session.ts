import {
  compactLogFields,
  logDurationFields,
  logEventFields,
} from "@cliparr/shared/logging";
import { type Response, Router } from "express";

import { deleteProviderAccount } from "@/db/providerAccountsRepository";
import {
  createRememberedProviderSession,
  getRememberedProviderSession,
  revokeRememberedProviderSession,
  rotateRememberedProviderSession,
} from "@/db/rememberedProviderSessionsRepository";
import { setNoStore } from "@/http/cacheControl";
import {
  CREDENTIAL_COOKIE_NAMES,
  getRememberedProviderSessionCookieOptions,
  getSessionCookieClearOptions,
  getSessionCookieOptions,
  readCookie,
} from "@/http/cookies";
import {
  asyncHandler,
  createApiError,
  throwNotAuthenticated,
} from "@/http/errors";
import { getServerLogger } from "@/logging";
import { getProvider } from "@/providers/registry";
import { getRequestSessionId } from "@/session/request";
import {
  deleteProviderSession,
  deleteProviderSessionsForProviderAccount,
  getProviderSession,
  restoreProviderSessionFromProviderAccount,
} from "@/session/store";

export const sessionRouter = Router();
const logger = getServerLogger("session");

sessionRouter.get(
  "/",
  asyncHandler(async (request, res) => {
    setNoStore(res);
    const startedAt = Date.now();
    const rememberedToken = readCookie(
      request.header("cookie"),
      CREDENTIAL_COOKIE_NAMES.rememberedSession,
    );
    const rememberedSession = getRememberedProviderSession(rememberedToken);
    const requestSessionId = getRequestSessionId(request);
    const cookieSession = getProviderSession(requestSessionId);
    const session =
      cookieSession ??
      restoreProviderSessionFromProviderAccount(
        rememberedSession?.providerAccountId,
      );
    if (!session) {
      // Another restore may already have refreshed the browser's shared
      // cookies. A failed request must not erase those newer credentials.
      if (rememberedToken) {
        revokeRememberedProviderSession(rememberedToken);
        logger.info("Remembered provider session was revoked.", {
          ...logEventFields("session.restore", "failure"),
          ...logDurationFields(startedAt),
          "session.remembered.present": true,
        });
      }
      throwNotAuthenticated();
    }

    const provider = getProvider(session.providerId);
    if (!provider) {
      throw createApiError(
        500,
        "provider_not_registered",
        "Session provider is not registered",
      );
    }

    const rememberedSessionMatches =
      rememberedSession?.providerAccountId === session.providerAccountId;
    const nextRememberedSession = rememberedSessionMatches
      ? undefined
      : createRememberedProviderSession(session.providerAccountId);
    if (rememberedToken && rememberedSession && !rememberedSessionMatches) {
      revokeRememberedProviderSession(rememberedToken);
    }

    // Rotate only after a successful restore, so failure cannot orphan a fresh
    // token that the client never receives.
    let rotatedRememberedToken: string | undefined;
    if (!cookieSession && rememberedToken && rememberedSession) {
      const rotated = rotateRememberedProviderSession(rememberedToken);
      if (rotated) {
        rotatedRememberedToken = rotated.token;
      }
      // A lost rotation race must also leave the shared remember cookie alone.
      // The session established above still authenticates this request.
    }

    res.cookie(
      CREDENTIAL_COOKIE_NAMES.session,
      session.id,
      getSessionCookieOptions(request.secure),
    );
    const nextRememberedToken =
      nextRememberedSession?.token ?? rotatedRememberedToken;
    if (nextRememberedToken) {
      res.cookie(
        CREDENTIAL_COOKIE_NAMES.rememberedSession,
        nextRememberedToken,
        getRememberedProviderSessionCookieOptions(request.secure),
      );
    }
    res.json({ session: provider.serializeSession(session) });

    if (!cookieSession && rememberedSession) {
      logger.info("Provider session restored.", {
        ...logEventFields("session.restore", "success"),
        ...logDurationFields(startedAt),
        "provider.id": session.providerId,
        "provider.account.id": session.providerAccountId,
      });
    }
  }),
);

function clearBrowserCookies(res: Response, secure: boolean) {
  const options = getSessionCookieClearOptions(secure);
  res.clearCookie(CREDENTIAL_COOKIE_NAMES.session, options);
  res.clearCookie(CREDENTIAL_COOKIE_NAMES.rememberedSession, options);
}

sessionRouter.delete("/browser", (request, res) => {
  setNoStore(res);
  revokeRememberedProviderSession(
    readCookie(
      request.header("cookie"),
      CREDENTIAL_COOKIE_NAMES.rememberedSession,
    ),
  );
  deleteProviderSession(getRequestSessionId(request));
  clearBrowserCookies(res, request.secure);
  res.status(204).end();
});

sessionRouter.delete("/", (request, res) => {
  setNoStore(res);
  const startedAt = Date.now();
  const requestSessionId = getRequestSessionId(request);
  const session = getProviderSession(requestSessionId);
  const rememberedToken = readCookie(
    request.header("cookie"),
    CREDENTIAL_COOKIE_NAMES.rememberedSession,
  );
  const rememberedSession = getRememberedProviderSession(rememberedToken);
  const providerAccountId =
    session?.providerAccountId ?? rememberedSession?.providerAccountId;
  revokeRememberedProviderSession(rememberedToken);
  let deletedSessionCount = 0;
  if (providerAccountId) {
    deletedSessionCount =
      deleteProviderSessionsForProviderAccount(providerAccountId);
  } else {
    deleteProviderSession(requestSessionId);
  }
  const deletedProviderAccount = providerAccountId
    ? deleteProviderAccount(providerAccountId)
    : false;
  clearBrowserCookies(res, request.secure);
  res.status(204).end();

  logger.info("Provider account disconnected.", {
    ...logEventFields("session.disconnect", "success"),
    ...logDurationFields(startedAt),
    ...compactLogFields({
      "provider.id": session?.providerId,
      "provider.account.id": providerAccountId,
      "session.deleted_count": deletedSessionCount,
      "session.remembered.present": Boolean(rememberedToken),
      "provider.account.deleted": deletedProviderAccount,
    }),
  });
});
