package config

import (
	"context"
	"errors"
	"strings"

	"github.com/ezmeterai/tools-be/internal/domain"
)

// SettingsProvider loads Flip and EasyWA credentials from environment configuration.
type SettingsProvider interface {
	GetFlipSetting(ctx context.Context) (domain.FlipSetting, error)
	GetEasyWASetting(ctx context.Context) (*domain.EasyWASetting, error)
}

// UsesFlipForwarder reports whether Flip requests use the static-IP forwarder proxy.
func (c Config) UsesFlipForwarder() bool {
	return !c.FlipDirect && strings.TrimSpace(c.ForwardURL) != ""
}

// GetFlipSetting returns Flip API credentials from Config (env-only).
// ForwardSecret is required only when using forwarder mode (!FlipDirect && ForwardURL != "").
func (c Config) GetFlipSetting(_ context.Context) (domain.FlipSetting, error) {
	apiKey := strings.TrimSpace(c.FlipAPIKey)
	forwardSecret := strings.TrimSpace(c.ForwardSecret)

	if apiKey == "" {
		return domain.FlipSetting{}, errors.New("FLIP_API_KEY is required")
	}
	if c.UsesFlipForwarder() && forwardSecret == "" {
		return domain.FlipSetting{}, errors.New("FORWARD_SECRET is required when FORWARD_URL is set and FLIP_DIRECT is false")
	}

	return domain.FlipSetting{
		APIKey:        apiKey,
		ForwardSecret: forwardSecret,
	}, nil
}

// GetEasyWASetting returns EasyWA credentials from Config (env-only),
// or nil when notifications are disabled or any required env var is missing.
func (c Config) GetEasyWASetting(_ context.Context) (*domain.EasyWASetting, error) {
	if c.DisableNotifications {
		return nil, nil
	}

	email := strings.TrimSpace(c.EasyWAEmail)
	secretKey := strings.TrimSpace(c.EasyWASecretKey)
	groupID := strings.TrimSpace(c.EasyWAGroupID)
	if email == "" || secretKey == "" || groupID == "" {
		return nil, nil
	}

	return &domain.EasyWASetting{
		Email:     email,
		SecretKey: secretKey,
		GroupID:   groupID,
	}, nil
}
