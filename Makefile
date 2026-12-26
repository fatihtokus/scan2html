.PHONY: clean build test build-frontend test-frontend e2e-test

clean:
	rm -rf count

build:
	go build -o count .

test:
	go test -race -v ./...

build-frontend:
	cd src/frontend-app && npm ci && npm run build
	bash scripts/assemble-report-template.sh

test-frontend:
	cd src/frontend-app && npm ci && npm test

# Critical-path smoke test: builds the real frontend bundle, generates real
# reports with the real Go binary, and loads them in a real browser to catch
# runtime regressions (e.g. a build-tooling bump breaking the bundle) that
# `go test` and `tsc`/`vite build` can't see. Run this before cutting a release.
e2e-test:
	cd test/e2e && npm ci && npx playwright install --with-deps chromium
	node test/e2e/run.mjs