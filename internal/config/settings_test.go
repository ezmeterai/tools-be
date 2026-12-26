package config

import (
	"context"
	"strings"
	"testing"
)

func baseValidConfig() Config {
	return Config{
		TransportMode:   "http",
		ReconDBDSN:      "user:pass@tcp(127.0.0.1:3306)/flip_recon",
		SysDBDSN:        "user:pass@tcp(127.0.0.1:3306)/ezmeterai_production",
		ReconMaxOpenConns: 15,
		DBMaxIdleConns:  5,
		FlipDirect:      true,
		FlipAPIKey:      "flip-api-key",
	}
}

func TestConfig_Validate_FlipCredentials(t *testing.T) {
	t.Run("missing FLIP_API_KEY in direct mode", func(t *testing.T) {
		cfg := baseValidConfig()
		cfg.FlipAPIKey = "   "
		cfg.FlipDirect = true
		cfg.ForwardURL = ""
		err := cfg.Validate()
		if err == nil || !strings.Contains(err.Error(), "FLIP_API_KEY is required") {
			t.Fatalf("expected FLIP_API_KEY error, got: %v", err)
		}
	})

	t.Run("missing FLIP_API_KEY in forwarder mode", func(t *testing.T) {
		cfg := baseValidConfig()
		cfg.FlipAPIKey = ""
		cfg.FlipDirect = false
		cfg.ForwardURL = "https://flip.ezmeterai.id/forward"
		cfg.ForwardSecret = "fwd-secret"
		err := cfg.Validate()
		if err == nil || !strings.Contains(err.Error(), "FLIP_API_KEY is required") {
			t.Fatalf("expected FLIP_API_KEY error, got: %v", err)
		}
	})

	t.Run("missing FORWARD_SECRET in forwarder mode", func(t *testing.T) {
		cfg := baseValidConfig()
		cfg.FlipDirect = false
		cfg.ForwardURL = "https://flip.ezmeterai.id/forward"
		cfg.ForwardSecret = ""
		err := cfg.Validate()
		if err == nil || !strings.Contains(err.Error(), "FORWARD_SECRET is required") {
			t.Fatalf("expected FORWARD_SECRET error, got: %v", err)
		}
	})

	t.Run("direct mode without FORWARD_SECRET when FORWARD_URL empty", func(t *testing.T) {
		cfg := baseValidConfig()
		cfg.FlipDirect = false
		cfg.ForwardURL = ""
		cfg.ForwardSecret = ""
		if err := cfg.Validate(); err != nil {
			t.Fatalf("expected valid config in direct mode without FORWARD_SECRET, got: %v", err)
		}
	})

	t.Run("direct mode without FORWARD_SECRET when FLIP_DIRECT true", func(t *testing.T) {
		cfg := baseValidConfig()
		cfg.FlipDirect = true
		cfg.ForwardURL = "https://flip.ezmeterai.id/forward"
		cfg.ForwardSecret = ""
		if err := cfg.Validate(); err != nil {
			t.Fatalf("expected valid config with FLIP_DIRECT=true without FORWARD_SECRET, got: %v", err)
		}
	})

	t.Run("valid without EASYWA vars regardless of DISABLE_NOTIFICATIONS", func(t *testing.T) {
		for _, disabled := range []bool{false, true} {
			cfg := baseValidConfig()
			cfg.DisableNotifications = disabled
			cfg.EasyWAEmail = ""
			cfg.EasyWASecretKey = ""
			cfg.EasyWAGroupID = ""
			if err := cfg.Validate(); err != nil {
				t.Fatalf("expected valid config with DisableNotifications=%v and empty EASYWA_*, got: %v", disabled, err)
			}
		}
	})
}

func TestConfig_GetFlipSetting(t *testing.T) {
	var _ SettingsProvider = Config{}

	t.Run("direct mode without forward secret succeeds", func(t *testing.T) {
		cfg := Config{
			FlipDirect:    true,
			FlipAPIKey:    "  direct-key  ",
			ForwardSecret: "",
		}
		got, err := cfg.GetFlipSetting(context.Background())
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.APIKey != "direct-key" || got.ForwardSecret != "" {
			t.Fatalf("unexpected FlipSetting: %+v", got)
		}
	})

	t.Run("forwarder mode requires forward secret", func(t *testing.T) {
		cfg := Config{
			FlipDirect:    false,
			ForwardURL:    "https://flip.ezmeterai.id/forward",
			FlipAPIKey:    "fwd-key",
			ForwardSecret: "   ",
		}
		if _, err := cfg.GetFlipSetting(context.Background()); err == nil || !strings.Contains(err.Error(), "FORWARD_SECRET is required") {
			t.Fatalf("expected FORWARD_SECRET error, got: %v", err)
		}

		cfg.ForwardSecret = "  fwd-secret  "
		got, err := cfg.GetFlipSetting(context.Background())
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.APIKey != "fwd-key" || got.ForwardSecret != "fwd-secret" {
			t.Fatalf("unexpected FlipSetting: %+v", got)
		}
	})

	t.Run("missing API key errors", func(t *testing.T) {
		cfg := Config{
			FlipDirect: true,
			FlipAPIKey: "",
		}
		if _, err := cfg.GetFlipSetting(context.Background()); err == nil || !strings.Contains(err.Error(), "FLIP_API_KEY is required") {
			t.Fatalf("expected FLIP_API_KEY error, got: %v", err)
		}
	})
}

func TestConfig_GetEasyWASetting(t *testing.T) {
	t.Run("complete env with notifications enabled", func(t *testing.T) {
		cfg := Config{
			DisableNotifications: false,
			EasyWAEmail:          "  ops@ez.id  ",
			EasyWASecretKey:      "  sec-123  ",
			EasyWAGroupID:        "  grp-456  ",
		}
		got, err := cfg.GetEasyWASetting(context.Background())
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got == nil || got.Email != "ops@ez.id" || got.SecretKey != "sec-123" || got.GroupID != "grp-456" {
			t.Fatalf("unexpected EasyWASetting: %+v", got)
		}
	})

	t.Run("disabled notifications returns nil even when env complete", func(t *testing.T) {
		cfg := Config{
			DisableNotifications: true,
			EasyWAEmail:          "ops@ez.id",
			EasyWASecretKey:      "sec-123",
			EasyWAGroupID:        "grp-456",
		}
		got, err := cfg.GetEasyWASetting(context.Background())
		if err != nil || got != nil {
			t.Fatalf("expected (nil, nil), got (%+v, %v)", got, err)
		}
	})

	t.Run("empty or partial env returns nil", func(t *testing.T) {
		cases := []Config{
			{DisableNotifications: false},
			{DisableNotifications: false, EasyWAEmail: "ops@ez.id"},
			{DisableNotifications: false, EasyWAEmail: "ops@ez.id", EasyWASecretKey: "sec-123"},
			{DisableNotifications: false, EasyWAEmail: "ops@ez.id", EasyWAGroupID: "grp-456"},
		}
		for i, cfg := range cases {
			got, err := cfg.GetEasyWASetting(context.Background())
			if err != nil || got != nil {
				t.Fatalf("case %d: expected (nil, nil), got (%+v, %v)", i, got, err)
			}
		}
	})
}

func TestLoad_ValidationErrorsAndDirectMode(t *testing.T) {
	t.Run("fails when FLIP_API_KEY missing", func(t *testing.T) {
		setRequiredDBEnv(t)
		t.Setenv("FLIP_API_KEY", "")
		t.Setenv("FORWARD_URL", "")
		t.Setenv("FLIP_DIRECT", "")
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FLIP_API_KEY is required") {
			t.Fatalf("expected FLIP_API_KEY error from Load(), got: %v", err)
		}
	})

	t.Run("fails in forwarder mode when FORWARD_SECRET missing", func(t *testing.T) {
		setRequiredDBEnv(t)
		t.Setenv("FORWARD_URL", "https://flip.ezmeterai.id/forward")
		t.Setenv("FLIP_DIRECT", "false")
		t.Setenv("FORWARD_SECRET", "")
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), "FORWARD_SECRET is required") {
			t.Fatalf("expected FORWARD_SECRET error from Load(), got: %v", err)
		}
	})

	t.Run("succeeds without EASYWA_* env vars", func(t *testing.T) {
		setRequiredDBEnv(t)
		t.Setenv("FORWARD_URL", "")
		t.Setenv("FLIP_DIRECT", "")
		t.Setenv("DISABLE_NOTIFICATIONS", "false")
		t.Setenv("EASYWA_EMAIL", "")
		t.Setenv("EASYWA_SECRET_KEY", "")
		t.Setenv("EASYWA_GROUP_ID", "")
		cfg, err := Load()
		if err != nil {
			t.Fatalf("expected Load() to succeed without EASYWA_*, got: %v", err)
		}
		wa, err := cfg.GetEasyWASetting(context.Background())
		if err != nil || wa != nil {
			t.Fatalf("expected (nil, nil) EasyWA setting, got (%+v, %v)", wa, err)
		}
	})
}
