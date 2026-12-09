<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * components: the components an administrator approved from the store (App\Support\Components): runtimes, models and
 * tools that apps load in the browser. One row per component; "provides" is the name apps ask for, and only one
 * approved component provides a name at a time. The previous version is kept on disk for a one-step roll back.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('components', function (Blueprint $table) {
            $table->string('id', 120)->primary();
            $table->string('provides', 120)->unique();
            $table->string('version', 40);
            $table->json('manifest');
            $table->foreignId('approved_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->string('previous_version', 40)->nullable();
            $table->timestamps();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('components');
    }
};
