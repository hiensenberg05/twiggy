from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import uuid
import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import settings
from app.database.session import get_db
from app.models.entities import ApiToken, User

_hasher = PasswordHasher()
_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def hash_api_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(user_id: str, expires_minutes: int | None = None) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": user_id,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_mcp_api_token(
    db: Session, user_id: str, label: str, expires_days: int = 30
) -> tuple[ApiToken, str]:
    raw_token = f"twg_live_{secrets.token_urlsafe(32)}"
    token_record = ApiToken(
        id=f"tok_{uuid.uuid4().hex[:16]}",
        user_id=user_id,
        label=label,
        token_prefix=raw_token[:14],
        token_hash=hash_api_token(raw_token),
        revoked=False,
        expires_at=datetime.now(timezone.utc) + timedelta(days=expires_days),
    )
    db.add(token_record)
    db.commit()
    db.refresh(token_record)
    return token_record, raw_token


def resolve_user_from_token(db: Session, raw_token: str) -> User:
    # 1. Personal MCP API token (twg_live_...)
    if raw_token.startswith("twg_live_"):
        token_hash = hash_api_token(raw_token)
        record = db.query(ApiToken).filter(ApiToken.token_hash == token_hash).first()
        if not record or record.revoked:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or revoked MCP API token.",
            )
        if record.expires_at.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="MCP API token has expired.",
            )
        user = db.query(User).filter(User.id == record.user_id, User.is_active.is_(True)).first()
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not active.")
        return user

    # 2. Signed JWT access token (signup/login/eval)
    try:
        payload = jwt.decode(
            raw_token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM]
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired token: {exc}",
        ) from exc

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token missing subject.")

    user = db.query(User).filter(User.id == user_id, User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found.")
    return user


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Bearer token.",
        )
    return resolve_user_from_token(db, credentials.credentials)
