package config

import (
	"os"
	"path/filepath"
	"testing"
)

func setRequiredDBEnv(t *testing.T) {
	t.Helper()
	t.Setenv("RECON_DB_DSN", "user:pass@tcp(127.0.0.1:3306)/flip_recon")
	t.Setenv("SYS_DB_DSN", "user:pass@tcp(127.0.0.1:3306)/ezmeterai_production")
	t.Setenv("FLIP_API_KEY", "test-flip-key")
	t.Setenv("FORWARD_SECRET", "")
}

func TestLoad_FlipDirectDefaults(t *testing.T) {
	setRequiredDBEnv(t)
	t.Setenv("FORWARD_URL", "")
	t.Setenv("FLIP_DIRECT", "")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected Load() to succeed without FORWARD_URL, got: %v", err)
	}
	if cfg.ForwardURL != "" {
		t.Fatalf("expected empty ForwardURL, got %q", cfg.ForwardURL)
	}
	if !cfg.FlipDirect {
		t.Fatal("expected FlipDirect=true when FORWARD_URL is empty")
	}
}

func TestLoad_ForwardURLDisablesFlipDirectByDefault(t *testing.T) {
	setRequiredDBEnv(t)
	t.Setenv("FORWARD_URL", "https://flip.ezmeterai.id/forward")
	t.Setenv("FLIP_DIRECT", "")
	t.Setenv("FORWARD_SECRET", "test-forward-secret")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected Load() to succeed with FORWARD_URL, got: %v", err)
	}
	if cfg.ForwardURL != "https://flip.ezmeterai.id/forward" {
		t.Fatalf("unexpected ForwardURL: %q", cfg.ForwardURL)
	}
	if cfg.FlipDirect {
		t.Fatal("expected FlipDirect=false when FORWARD_URL is set and FLIP_DIRECT is unset")
	}
}

func TestLoad_FlipDirectExplicitOverride(t *testing.T) {
	setRequiredDBEnv(t)
	t.Setenv("FORWARD_URL", "https://flip.ezmeterai.id/forward")
	t.Setenv("FLIP_DIRECT", "true")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected Load() to succeed, got: %v", err)
	}
	if !cfg.FlipDirect {
		t.Fatal("expected FlipDirect=true when explicitly set")
	}
}

func TestLoadDotEnv(t *testing.T) {
	if err := LoadDotEnv(""); err != nil {
		t.Fatalf("empty path should return nil, got %v", err)
	}
	if err := LoadDotEnv(filepath.Join(t.TempDir(), "missing.env")); err != nil {
		t.Fatalf("missing file should return nil, got %v", err)
	}

	envFile := filepath.Join(t.TempDir(), ".env")
	content := "# comment\n\nTEST_DOTENV_PLAIN=hello\nTEST_DOTENV_DQ=\"quoted value\"\nTEST_DOTENV_SQ='single'\nTEST_DOTENV_PRESET=fromfile\nINVALID_LINE\n"
	if err := os.WriteFile(envFile, []byte(content), 0o600); err != nil {
		t.Fatalf("write temp env: %v", err)
	}
	t.Setenv("TEST_DOTENV_PLAIN", "")
	t.Setenv("TEST_DOTENV_DQ", "")
	t.Setenv("TEST_DOTENV_SQ", "")
	_ = os.Unsetenv("TEST_DOTENV_PLAIN")
	_ = os.Unsetenv("TEST_DOTENV_DQ")
	_ = os.Unsetenv("TEST_DOTENV_SQ")
	t.Setenv("TEST_DOTENV_PRESET", "existing")

	if err := LoadDotEnv(envFile); err != nil {
		t.Fatalf("LoadDotEnv failed: %v", err)
	}
	if got := os.Getenv("TEST_DOTENV_PLAIN"); got != "hello" {
		t.Fatalf("TEST_DOTENV_PLAIN = %q, want hello", got)
	}
	if got := os.Getenv("TEST_DOTENV_DQ"); got != "quoted value" {
		t.Fatalf("TEST_DOTENV_DQ = %q, want 'quoted value'", got)
	}
	if got := os.Getenv("TEST_DOTENV_SQ"); got != "single" {
		t.Fatalf("TEST_DOTENV_SQ = %q, want single", got)
	}
	if got := os.Getenv("TEST_DOTENV_PRESET"); got != "existing" {
		t.Fatalf("TEST_DOTENV_PRESET = %q, want existing (must not overwrite)", got)
	}
}
