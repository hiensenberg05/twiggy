from typing import Literal
from pydantic import BaseModel, ConfigDict, Field

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]


class SignupRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)
    name: str = Field(default="Twiggy User", min_length=1, max_length=120)
    city: str = Field(default="Bengaluru")
    address: str = Field(default="Indiranagar, Bengaluru")
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, ge=50, le=50000)


class LoginRequest(BaseModel):
    email: str
    password: str


class AuthResponse(BaseModel):
    token: str
    user_id: str
    email: str
    name: str


class EvalTokenRequest(BaseModel):
    diet: DietType = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=50, le=50000)
    address: str | None = None


class EvalTokenResponse(BaseModel):
    token: str


class McpTokenCreateRequest(BaseModel):
    label: str = Field(default="External MCP Client", min_length=1, max_length=120)
    expires_days: int = Field(default=30, ge=1, le=365)


class McpTokenCreateResponse(BaseModel):
    id: str
    label: str
    prefix: str
    token: str
    expires_at: str


class McpTokenOut(BaseModel):
    id: str
    label: str
    prefix: str
    revoked: bool
    expires_at: str
    created_at: str


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    city: str | None = None
    address: str | None = None
    diet: DietType | None = None
    allergens: list[str] | None = None
    budget: int | None = Field(default=None, ge=50, le=50000)


class ProfileOut(BaseModel):
    user_id: str
    email: str
    name: str
    city: str
    address: str
    diet: DietType
    allergens: list[str]
    budget: int


class RestaurantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    city: str
    cuisine: str
    description: str
    lat: float
    lng: float
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    eta_minutes: int | None = None


class DishOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float


class AddToCartRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=50)


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    extra_approved: bool = False
